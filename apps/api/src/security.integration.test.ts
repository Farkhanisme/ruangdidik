import { createHash, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerExamRoutes } from './exams/routes.js';
import { registerParticipantRoutes } from './participant/routes.js';
import { createCan } from './rbac/can.js';
import { registerStudentRoutes } from './students/routes.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // CI menyuntik env langsung.
}

const ownerUrl = process.env.DATABASE_URL;
const appPassword = process.env.APP_RW_PASSWORD;
const redisUrl = process.env.REDIS_URL;
if (!ownerUrl || !appPassword || !redisUrl) throw new Error('env belum lengkap');

const SECRET = 'rahasia-uji-yang-cukup-panjang-32';
const PASSWORD = 'kata-sandi-uji-123';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const codeA = `SA${id}`;
const codeB = `SB${id}`;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerStudentRoutes(app, { pool: db, secret: SECRET, can });
registerExamRoutes(app, { pool: db, secret: SECRET, can });
registerParticipantRoutes(app, { pool: db, secret: SECRET });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolA: string;
let schoolB: string;
let studentA2Token: string;
let studentB: string;
let classB: string;
let examA: string;
let examB: string;
let pairExam: string;
let answerKey: Record<string, unknown>;

const login = async (school: string, username: string) => {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { school, username, password: PASSWORD },
  });
  expect(res.statusCode).toBe(200);
  return res.json().data as { accessToken: string; sessionId: string };
};

const addSchool = async (code: string, name: string) =>
  (
    await owner.query('insert into schools (code, name, level) values ($1, $2, $3) returning id', [
      code,
      name,
      'MTs',
    ])
  ).rows[0].id as string;

const addUser = async (school: string, username: string, role: string) => {
  const hash = await hashPassword(PASSWORD);
  const userId = (
    await owner.query(
      'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
      [school, username, hash, username],
    )
  ).rows[0].id as string;
  await owner.query('insert into user_roles (school_id, user_id, role) values ($1, $2, $3)', [
    school,
    userId,
    role,
  ]);
  return userId;
};

let yearA: string;
let termA: string;
let subjectA: string;

const addAcademic = async (school: string, suffix: string) => {
  const year = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [school],
    )
  ).rows[0].id as string;
  const term = (
    await owner.query(
      "insert into terms (school_id, academic_year_id, name, starts_on, ends_on) values ($1, $2, 'Ganjil', '2026-07-01', '2026-12-31') returning id",
      [school, year],
    )
  ).rows[0].id as string;
  const subject = (
    await owner.query(
      'insert into subjects (school_id, code, name) values ($1, $2, $3) returning id',
      [school, `INF${suffix}`, 'Informatika'],
    )
  ).rows[0].id as string;
  return { year, term, subject };
};

const addExam = async (input: {
  school: string;
  year: string;
  term: string;
  subject: string;
  title: string;
}) => {
  const examId = (
    await owner.query(
      `insert into exams (school_id, academic_year_id, term_id, subject_id, title, duration_minutes,
                          scheduled_start_at, scheduled_end_at, status)
       values ($1, $2, $3, $4, $5, 90, now() - interval '10 minutes', now() + interval '90 minutes', 'published')
       returning id`,
      [input.school, input.year, input.term, input.subject, input.title],
    )
  ).rows[0].id as string;
  const packageId = (
    await owner.query(
      `insert into exam_package_versions
         (school_id, exam_id, version, checksum, signature, storage_key, answer_key, question_count)
       values ($1, $2, 1, $3, $4, $5, $6, 1) returning id`,
      [input.school, examId, 'a'.repeat(64), 'b'.repeat(64), `db://${examId}`, answerKey],
    )
  ).rows[0].id as string;
  return { examId, packageId };
};

const sessionToken = (label: string) => `${label}-${id}-${'x'.repeat(20)}`;

const addParticipant = async (input: {
  school: string;
  examId: string;
  packageId: string;
  studentId: string;
  label: string;
}) =>
  (
    await owner.query(
      `insert into exam_participants
         (school_id, exam_id, package_version_id, student_id, status, started_at,
          server_deadline_at, shuffle_seed, session_token_hash)
       values ($1, $2, $3, $4, 'started', now(), now() + interval '60 minutes', $5, $6)
       returning id`,
      [
        input.school,
        input.examId,
        input.packageId,
        input.studentId,
        `seed-${input.label}`,
        sha256(sessionToken(input.label)),
      ],
    )
  ).rows[0].id as string;

beforeAll(async () => {
  schoolA = await addSchool(codeA, 'Sekuriti A');
  schoolB = await addSchool(codeB, 'Sekuriti B');

  await addUser(schoolA, `sec_admin_a_${id}`, 'school_admin');
  await addUser(schoolB, `sec_admin_b_${id}`, 'school_admin');
  const userA1 = await addUser(schoolA, `sec_siswa_a1_${id}`, 'student');
  const userA2 = await addUser(schoolA, `sec_siswa_a2_${id}`, 'student');
  const userB = await addUser(schoolB, `sec_siswa_b_${id}`, 'student');

  const academicA = await addAcademic(schoolA, id);
  yearA = academicA.year;
  termA = academicA.term;
  subjectA = academicA.subject;
  const academicB = await addAcademic(schoolB, `${id}b`);

  classB = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, '7B') returning id",
      [schoolB, academicB.year],
    )
  ).rows[0].id as string;

  const addStudent = async (school: string, user: string, name: string) =>
    (
      await owner.query(
        'insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, $3, $4) returning id',
        [school, user, name, randomUUID().replaceAll('-', '')],
      )
    ).rows[0].id as string;
  const sA1 = await addStudent(schoolA, userA1, 'Siswa A Satu');
  const sA2 = await addStudent(schoolA, userA2, 'Siswa A Dua');
  const sB = await addStudent(schoolB, userB, 'Siswa B');

  answerKey = { exam: { id: 'x', title: 'x' }, classes: [], questions: [] };
  const a = await addExam({
    school: schoolA,
    year: yearA,
    term: termA,
    subject: subjectA,
    title: 'Ujian A',
  });
  examA = a.examId;
  const b = await addExam({
    school: schoolB,
    year: academicB.year,
    term: academicB.term,
    subject: academicB.subject,
    title: 'Ujian B',
  });
  examB = b.examId;
  // Ujian dengan dua peserta untuk menguji token sesi terikat ke peserta.
  const pair = await addExam({
    school: schoolA,
    year: yearA,
    term: termA,
    subject: subjectA,
    title: 'Ujian Pasangan',
  });
  pairExam = pair.examId;

  const base = { school: schoolA };
  await addParticipant({
    ...base,
    examId: examA,
    packageId: a.packageId,
    studentId: sA1,
    label: 'a1',
  });
  await addParticipant({
    ...base,
    examId: pairExam,
    packageId: pair.packageId,
    studentId: sA1,
    label: 'p1',
  });
  await addParticipant({
    ...base,
    examId: pairExam,
    packageId: pair.packageId,
    studentId: sA2,
    label: 'p2',
  });

  const loginA2 = await login(codeA, `sec_siswa_a2_${id}`);
  studentA2Token = loginA2.accessToken;
  studentB = sB;
});

afterAll(async () => {
  const ids = [[schoolA, schoolB]];
  const tables =
    'exam_answers exam_events exam_deadline_extensions exam_participants exam_package_versions exam_questions exam_classes exams question_options questions student_enrollments guardian_students guardians students classes terms academic_years subjects credential_issuances credential_sequences user_roles sessions audit_logs users'.split(
      ' ',
    );

  for (const table of tables) {
    await owner.query(`delete from ${table} where school_id = any($1::uuid[])`, ids);
  }
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('token akses', () => {
  it('menolak token kosong, rusak, tanda tangan salah, kedaluwarsa, dan alg none', async () => {
    const url = '/v1/me';
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'GET', url, headers: bearer('bukan.jwt.sama-sekali') }))
        .statusCode,
    ).toBe(401);

    const key = new TextEncoder().encode(SECRET);
    const claims = { sid: randomUUID(), school: schoolA, sub: `sec_siswa_a1_${id}` };
    const expired = await new SignJWT({ sid: claims.sid, school: claims.school })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.sub)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(key);
    expect((await app.inject({ method: 'GET', url, headers: bearer(expired) })).statusCode).toBe(
      401,
    );

    const wrongKey = await new SignJWT({ sid: claims.sid, school: claims.school })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.sub)
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('kunci-lain-yang-cukup-panjang-32'));
    expect((await app.inject({ method: 'GET', url, headers: bearer(wrongKey) })).statusCode).toBe(
      401,
    );

    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 }),
    ).toString('base64url');
    expect(
      (await app.inject({ method: 'GET', url, headers: bearer(`${header}.${body}.`) })).statusCode,
    ).toBe(401);
  });
});

describe('IDOR antar-siswa', () => {
  it('siswa tanpa peserta tidak bisa membuka paket/hasil ujian siswa lain', async () => {
    const packageRes = await app.inject({
      method: 'GET',
      url: `/v1/participant/exams/${examA}/package`,
      headers: bearer(studentA2Token),
    });
    expect(packageRes.statusCode).toBe(404);
    expect(packageRes.json().error.code).toBe('PARTICIPANT_NOT_FOUND');

    const resultRes = await app.inject({
      method: 'GET',
      url: `/v1/participant/exams/${examA}/result`,
      headers: bearer(studentA2Token),
    });
    expect(resultRes.statusCode).toBe(404);

    const listed = await app.inject({
      method: 'GET',
      url: '/v1/participant/exams',
      headers: bearer(studentA2Token),
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().data.map((row: { examId: string }) => row.examId)).not.toContain(examA);
  });

  it('token sesi peserta lain ditolak saat submit', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${pairExam}/submit`,
      headers: bearer(studentA2Token),
      payload: { sessionToken: sessionToken('p1'), answers: [] },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_SESSION');
  });
});

describe('batas tenant lewat API', () => {
  let adminTokenA: string;

  beforeAll(async () => {
    adminTokenA = (await login(codeA, `sec_admin_a_${id}`)).accessToken;
  });

  it('admin sekolah lain tidak bisa membaca atau menulis data tenant', async () => {
    const checks: [string, string, number][] = [
      ['GET', `/v1/exams/${examB}/monitor`, 404],
      ['GET', `/v1/exams/${examB}/results`, 404],
      ['GET', `/v1/students/${studentB}/qr-card.pdf`, 404],
      ['GET', `/v1/students/qr-cards.pdf?classId=${classB}`, 404],
    ];
    for (const [method, url, status] of checks) {
      const res = await app.inject({ method: method as 'GET', url, headers: bearer(adminTokenA) });
      expect(res.statusCode, url).toBe(status);
    }

    const exportRes = await app.inject({
      method: 'POST',
      url: '/v1/students/credentials/export',
      headers: bearer(adminTokenA),
      payload: { classId: classB },
    });
    expect(exportRes.statusCode).toBe(404);

    const givenClass = await app.inject({
      method: 'POST',
      url: '/v1/students',
      headers: bearer(adminTokenA),
      payload: { fullName: 'Siswa Salah Tenant', classId: classB },
    });
    expect(givenClass.statusCode).toBe(404);

    const students = await app.inject({
      method: 'GET',
      url: '/v1/students?limit=100',
      headers: bearer(adminTokenA),
    });
    expect(students.statusCode).toBe(200);
    expect(students.json().data.map((row: { full_name: string }) => row.full_name)).not.toContain(
      'Siswa B',
    );

    const exams = await app.inject({
      method: 'GET',
      url: '/v1/exams?limit=100',
      headers: bearer(adminTokenA),
    });
    expect(exams.statusCode).toBe(200);
    expect(exams.json().data.map((row: { title: string }) => row.title)).not.toContain('Ujian B');
  });
});
