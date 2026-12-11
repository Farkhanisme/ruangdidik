import { randomUUID } from 'node:crypto';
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

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const code = `R${id}`;
const questionId = randomUUID();
const correctOptionId = randomUUID();
const wrongOptionId = randomUUID();

const app = buildApp({ db, redis });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerExamRoutes(app, { pool: db, secret: SECRET, can: createCan({ pool: db, ttlSeconds: 0 }) });
registerParticipantRoutes(app, { pool: db, secret: SECRET });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let examId: string;
let participantId: string;
let adminToken: string;
let teacherToken: string;
let studentToken: string;

const answerKey = {
  exam: { id: 'exam', title: 'Monitor' },
  classes: [],
  questions: [
    {
      id: questionId,
      position: 1,
      code: null,
      stemText: '<p>Soal</p>',
      direction: 'ltr',
      groupId: null,
      stimulus: null,
      scoreWeight: 1,
      options: [
        {
          id: correctOptionId,
          label: 'A',
          contentText: 'Benar',
          contentMediaId: null,
          isCorrect: true,
        },
        {
          id: wrongOptionId,
          label: 'B',
          contentText: 'Salah',
          contentMediaId: null,
          isCorrect: false,
        },
      ],
    },
  ],
};

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Monitor Uji', 'MTs') returning id",
      [code],
    )
  ).rows[0].id as string;

  const insertUser = async (username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [schoolId, username, hash, username],
      )
    ).rows[0].id as string;

  const adminId = await insertUser(`mon_admin_${id}`);
  const teacherId = await insertUser(`mon_guru_${id}`);
  const studentUser = await insertUser(`mon_siswa_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'teacher_staff'), ($1, $4, 'student')",
    [schoolId, adminId, teacherId, studentUser],
  );

  const studentId = (
    await owner.query(
      "insert into students (school_id, user_id, full_name, nisn, qr_token) values ($1, $2, 'Siswa Monitor', '001', $3) returning id",
      [schoolId, studentUser, `qr-${id}`],
    )
  ).rows[0].id as string;

  const yearId = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [schoolId],
    )
  ).rows[0].id as string;
  const termId = (
    await owner.query(
      "insert into terms (school_id, academic_year_id, name, starts_on, ends_on) values ($1, $2, 'Ganjil', '2026-07-01', '2026-12-31') returning id",
      [schoolId, yearId],
    )
  ).rows[0].id as string;
  const subjectId = (
    await owner.query(
      "insert into subjects (school_id, code, name) values ($1, 'INF', 'Informatika') returning id",
      [schoolId],
    )
  ).rows[0].id as string;

  await owner.query(
    "insert into questions (id, school_id, subject_id, stem_text) values ($1, $2, $3, 'Soal')",
    [questionId, schoolId, subjectId],
  );
  await owner.query(
    `insert into question_options (id, school_id, question_id, label, content_text, is_correct)
     values ($1, $2, $3, 'A', 'Benar', true), ($4, $2, $3, 'B', 'Salah', false)`,
    [correctOptionId, schoolId, questionId, wrongOptionId],
  );

  examId = (
    await owner.query(
      `insert into exams (school_id, academic_year_id, term_id, subject_id, title, duration_minutes,
                          scheduled_start_at, scheduled_end_at, status)
       values ($1, $2, $3, $4, 'Ujian Monitor', 90, now() - interval '10 minutes',
               now() + interval '90 minutes', 'published') returning id`,
      [schoolId, yearId, termId, subjectId],
    )
  ).rows[0].id as string;

  const packageId = (
    await owner.query(
      `insert into exam_package_versions
         (school_id, exam_id, version, checksum, signature, storage_key, answer_key, question_count)
       values ($1, $2, 1, 'abc', 'def', 'db://x', $3, 1) returning id`,
      [schoolId, examId, answerKey],
    )
  ).rows[0].id as string;

  participantId = (
    await owner.query(
      `insert into exam_participants
         (school_id, exam_id, package_version_id, student_id, status, started_at,
          server_deadline_at, shuffle_seed)
       values ($1, $2, $3, $4, 'started', now(), now() + interval '60 minutes', 'seed')
       returning id`,
      [schoolId, examId, packageId, studentId],
    )
  ).rows[0].id as string;

  await owner.query(
    `insert into exam_answers (school_id, participant_id, question_id, selected_option_id, is_flagged)
     values ($1, $2, $3, $4, true)`,
    [schoolId, participantId, questionId, correctOptionId],
  );
  await owner.query(
    `insert into exam_events (school_id, participant_id, event_uuid, type, occurred_at)
     values ($1, $2, $3, 'clock_tamper', now()), ($1, $2, $4, 'screenshot_attempt', now())`,
    [schoolId, participantId, randomUUID(), randomUUID()],
  );

  const login = async (username: string) =>
    (
      await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { school: code, username, password: PASSWORD },
      })
    ).json().data.accessToken as string;

  adminToken = await login(`mon_admin_${id}`);
  teacherToken = await login(`mon_guru_${id}`);
  studentToken = await login(`mon_siswa_${id}`);
});

afterAll(async () => {
  const ids = [[schoolId]];
  await owner.query('delete from exam_answers where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_events where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_deadline_extensions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_participants where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_package_versions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exams where school_id = any($1::uuid[])', ids);
  await owner.query('delete from question_options where school_id = any($1::uuid[])', ids);
  await owner.query('delete from questions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from terms where school_id = any($1::uuid[])', ids);
  await owner.query('delete from academic_years where school_id = any($1::uuid[])', ids);
  await owner.query('delete from subjects where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('monitor ujian', () => {
  it('menampilkan status, progress, dan flag peserta', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}/monitor`,
      headers: bearer(teacherToken),
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.summary).toMatchObject({ total: 1, started: 1, submitted: 0, flags: 2 });
    expect(data.participants[0]).toMatchObject({
      studentName: 'Siswa Monitor',
      answered: 1,
      flagged: 1,
      integrityFlags: 2,
      status: 'started',
      lastSeenAt: null,
    });
  });

  it('bulk-start menetapkan satu deadline kelas dan sesi menghormatinya', async () => {
    await owner.query(
      "update exam_participants set status = 'invited', started_at = null, server_deadline_at = null where id = $1",
      [participantId],
    );

    const forbidden = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/bulk-start`,
      headers: bearer(teacherToken),
      payload: {},
    });
    expect(forbidden.statusCode).toBe(403);

    const started = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/bulk-start`,
      headers: bearer(adminToken),
      payload: {},
    });
    expect(started.statusCode).toBe(200);
    expect(started.json().data).toMatchObject({ started: 1, alreadyStarted: 0 });

    const stored = await owner.query(
      'select status, server_deadline_at from exam_participants where id = $1',
      [participantId],
    );
    expect(stored.rows[0].status).toBe('started');
    const bulkDeadline = new Date(stored.rows[0].server_deadline_at);

    // Siswa yang membuka aplikasi belakangan memakai deadline yang sama.
    const session = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${examId}/session`,
      headers: bearer(studentToken),
    });
    expect(session.statusCode).toBe(200);
    const sessionDeadline = new Date(session.json().data.serverDeadlineAt);
    expect(Math.abs(sessionDeadline.getTime() - bulkDeadline.getTime())).toBeLessThan(2_000);

    const again = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/bulk-start`,
      headers: bearer(adminToken),
      payload: {},
    });
    expect(again.json().data).toMatchObject({ started: 0, alreadyStarted: 1 });

    const audit = await owner.query(
      "select count(*)::int as n from audit_logs where school_id = $1 and action = 'exam.bulk_started'",
      [schoolId],
    );
    expect(audit.rows[0].n).toBe(2);
  });

  it('memperpanjang waktu peserta dan mencatat audit', async () => {
    const before = await owner.query(
      'select server_deadline_at from exam_participants where id = $1',
      [participantId],
    );

    const res = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/participants/${participantId}/extend`,
      headers: bearer(adminToken),
      payload: { extraMinutes: 10, reason: 'Koneksi terputus' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.serverDeadlineAt).toBeTruthy();

    const after = await owner.query(
      'select server_deadline_at from exam_participants where id = $1',
      [participantId],
    );
    expect(new Date(after.rows[0].server_deadline_at).getTime()).toBeGreaterThan(
      new Date(before.rows[0].server_deadline_at).getTime(),
    );

    const extension = await owner.query(
      'select extra_minutes, reason from exam_deadline_extensions where participant_id = $1',
      [participantId],
    );
    expect(extension.rows[0]).toMatchObject({ extra_minutes: 10, reason: 'Koneksi terputus' });

    const teacher = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/participants/${participantId}/extend`,
      headers: bearer(teacherToken),
      payload: { extraMinutes: 5, reason: 'x' },
    });
    expect(teacher.statusCode).toBe(403);

    const unknown = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/participants/${randomUUID()}/extend`,
      headers: bearer(adminToken),
      payload: { extraMinutes: 5, reason: 'x' },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it('submit paksa menilai jawaban tersimpan dan idempoten', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/participants/${participantId}/force-submit`,
      headers: bearer(adminToken),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({
      alreadySubmitted: false,
      score: 100,
      correctCount: 1,
      totalCount: 1,
    });

    const again = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/participants/${participantId}/force-submit`,
      headers: bearer(adminToken),
    });
    expect(again.json().data).toMatchObject({ alreadySubmitted: true, score: 100 });

    const monitor = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}/monitor`,
      headers: bearer(adminToken),
    });
    expect(monitor.json().data.summary.submitted).toBe(1);
  });
});
