import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Document, Packer, Paragraph } from 'docx';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerExamRoutes } from './exams/routes.js';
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
const code = `V${id}`;
const otherCode = `W${id}`;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerExamRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let otherSchoolId: string;
let subjectId: string;
let otherSubjectId: string;
let otherMediaId: string;
let yearId: string;
let termId: string;
let classId: string;
let otherYearClassId: string;
let foreignSubjectQuestionId: string;
let studentUserId: string;
let participantStudentId: string;
let emptyClassId: string;
let adminToken: string;
let teacherToken: string;
let studentToken: string;
let outsiderToken: string;

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

const questionPayload = (overrides: Record<string, unknown> = {}) => ({
  subjectId,
  stemText: '<p>Berapa <strong>1 + 1</strong>?</p><script>alert(1)</script>',
  direction: 'ltr',
  options: [
    { label: 'A', contentText: '2', isCorrect: true },
    { label: 'B', contentText: '3', isCorrect: false },
    { label: 'C', contentText: '4', isCorrect: false },
  ],
  ...overrides,
});

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Bank Soal', 'MTs') returning id",
      [code],
    )
  ).rows[0].id as string;
  otherSchoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Bank Soal Lain', 'MTs') returning id",
      [otherCode],
    )
  ).rows[0].id as string;

  const insert = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, hash, username],
      )
    ).rows[0].id as string;

  const adminId = await insert(schoolId, `soal_admin_${id}`);
  const teacherId = await insert(schoolId, `soal_guru_${id}`);
  const studentId = await insert(schoolId, `soal_siswa_${id}`);
  const outsiderId = await insert(otherSchoolId, `soal_lain_${id}`);
  await owner.query(
    `insert into user_roles (school_id, user_id, role) values
       ($1, $2, 'school_admin'), ($1, $3, 'teacher_staff'), ($1, $4, 'student'), ($5, $6, 'school_admin')`,
    [schoolId, adminId, teacherId, studentId, otherSchoolId, outsiderId],
  );

  subjectId = (
    await owner.query(
      "insert into subjects (school_id, code, name) values ($1, 'MTK', 'Matematika') returning id",
      [schoolId],
    )
  ).rows[0].id as string;
  otherSubjectId = (
    await owner.query(
      "insert into subjects (school_id, code, name) values ($1, 'MTK', 'Matematika') returning id",
      [otherSchoolId],
    )
  ).rows[0].id as string;
  yearId = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [schoolId],
    )
  ).rows[0].id as string;
  termId = (
    await owner.query(
      "insert into terms (school_id, academic_year_id, name, starts_on, ends_on) values ($1, $2, 'Ganjil', '2026-07-01', '2026-12-31') returning id",
      [schoolId, yearId],
    )
  ).rows[0].id as string;
  classId = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, 'VII A') returning id",
      [schoolId, yearId],
    )
  ).rows[0].id as string;
  const otherYearId = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2025/2026', '2025-07-01', '2026-06-30') returning id",
      [schoolId],
    )
  ).rows[0].id as string;
  otherYearClassId = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, 'VII Lama') returning id",
      [schoolId, otherYearId],
    )
  ).rows[0].id as string;
  foreignSubjectQuestionId = (
    await owner.query(
      "insert into questions (school_id, subject_id, stem_text) values ($1, $2, 'Soal mapel lain') returning id",
      [schoolId, otherSubjectId],
    )
  ).rows[0].id as string;

  studentUserId = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'peserta_ujian', 'x', 'Peserta Ujian', false) returning id",
      [schoolId],
    )
  ).rows[0].id as string;
  participantStudentId = (
    await owner.query(
      "insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, 'Peserta Ujian', $3) returning id",
      [schoolId, studentUserId, `qr-peserta-${id}`],
    )
  ).rows[0].id as string;
  await owner.query(
    `insert into student_enrollments (school_id, student_id, class_id, academic_year_id)
     values ($1, $2, $3, $4)`,
    [schoolId, participantStudentId, classId, yearId],
  );
  emptyClassId = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 8, 'VIII Kosong') returning id",
      [schoolId, yearId],
    )
  ).rows[0].id as string;

  otherMediaId = (
    await owner.query(
      "insert into media_files (school_id, storage_key, mime, size_bytes, sha256) values ($1, $2, 'image/png', 10, 'x') returning id",
      [otherSchoolId, `${otherSchoolId}/other.png`],
    )
  ).rows[0].id as string;

  adminToken = await login(code, `soal_admin_${id}`);
  teacherToken = await login(code, `soal_guru_${id}`);
  studentToken = await login(code, `soal_siswa_${id}`);
  outsiderToken = await login(otherCode, `soal_lain_${id}`);
});

afterAll(async () => {
  const ids = [[schoolId, otherSchoolId]];
  await owner.query('delete from exam_answers where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_events where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_participants where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_package_versions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_questions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_classes where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exams where school_id = any($1::uuid[])', ids);
  await owner.query('delete from question_options where school_id = any($1::uuid[])', ids);
  await owner.query('delete from questions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from question_groups where school_id = any($1::uuid[])', ids);
  await owner.query('delete from student_enrollments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from media_files where school_id = any($1::uuid[])', ids);
  await owner.query('delete from classes where school_id = any($1::uuid[])', ids);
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

describe('bank soal', () => {
  it('membuat grup dan soal, membersihkan HTML, menyimpan versi', async () => {
    const group = await app.inject({
      method: 'POST',
      url: '/v1/question-groups',
      headers: bearer(adminToken),
      payload: { subjectId, title: 'Stimulus 1', stimulusText: 'Bacaan <b>ini</b>' },
    });
    expect(group.statusCode).toBe(201);
    const groupId = group.json().data.id as string;

    const created = await app.inject({
      method: 'POST',
      url: '/v1/questions',
      headers: bearer(adminToken),
      payload: questionPayload({ groupId }),
    });
    expect(created.statusCode).toBe(201);
    const data = created.json().data;
    expect(data).toMatchObject({ version: 1, option_count: 3, group_id: groupId });
    expect(data.stem_text).not.toContain('<script');
    expect(data.stem_text).toContain('<strong>1 + 1</strong>');
    expect(data.options).toHaveLength(3);

    const list = await app.inject({
      method: 'GET',
      url: `/v1/questions?subjectId=${subjectId}&q=Berapa`,
      headers: bearer(teacherToken),
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);

    const detail = await app.inject({
      method: 'GET',
      url: `/v1/questions/${data.id}`,
      headers: bearer(teacherToken),
    });
    expect(detail.json().data.options.map((option: { label: string }) => option.label)).toEqual([
      'A',
      'B',
      'C',
    ]);
  });

  it('menolak dua kunci, label ganda, media sekolah lain, dan peran tanpa izin', async () => {
    const twoCorrect = await app.inject({
      method: 'POST',
      url: '/v1/questions',
      headers: bearer(adminToken),
      payload: questionPayload({
        options: [
          { label: 'A', contentText: '2', isCorrect: true },
          { label: 'B', contentText: '3', isCorrect: true },
        ],
      }),
    });
    expect(twoCorrect.statusCode).toBe(400);

    const duplicateLabel = await app.inject({
      method: 'POST',
      url: '/v1/questions',
      headers: bearer(adminToken),
      payload: questionPayload({
        options: [
          { label: 'A', contentText: '2', isCorrect: true },
          { label: 'A', contentText: '3', isCorrect: false },
        ],
      }),
    });
    expect(duplicateLabel.statusCode).toBe(400);

    const foreignMedia = await app.inject({
      method: 'POST',
      url: '/v1/questions',
      headers: bearer(adminToken),
      payload: questionPayload({
        options: [
          { label: 'A', contentText: '2', isCorrect: true },
          { label: 'B', contentMediaId: otherMediaId, isCorrect: false },
        ],
      }),
    });
    expect(foreignMedia.statusCode).toBe(400);
    expect(foreignMedia.json().error.code).toBe('MEDIA_NOT_FOUND');

    const teacherWrite = await app.inject({
      method: 'POST',
      url: '/v1/questions',
      headers: bearer(teacherToken),
      payload: questionPayload(),
    });
    expect(teacherWrite.statusCode).toBe(403);
  });

  it('mengubah soal dengan versi dan menolak versi basi', async () => {
    const list = await app.inject({
      method: 'GET',
      url: `/v1/questions?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const question = (list.json().data as { id: string; version: number }[])[0]!;

    const updated = await app.inject({
      method: 'PATCH',
      url: `/v1/questions/${question.id}`,
      headers: bearer(adminToken),
      payload: {
        version: question.version,
        stemText: '<p>Berapa 2 + 2?</p>',
        options: [
          { label: 'A', contentText: '4', isCorrect: true },
          { label: 'B', contentText: '5', isCorrect: false },
          { label: 'C', contentText: '6', isCorrect: false },
          { label: 'D', contentText: '7', isCorrect: false },
        ],
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data).toMatchObject({ version: question.version + 1, option_count: 4 });

    const stale = await app.inject({
      method: 'PATCH',
      url: `/v1/questions/${question.id}`,
      headers: bearer(adminToken),
      payload: { version: question.version, status: 'review' },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('VERSION_CONFLICT');
  });

  it('menyembunyikan soal sekolah lain dan menolak baca oleh siswa', async () => {
    const list = await app.inject({
      method: 'GET',
      url: `/v1/questions?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const questionId = (list.json().data as { id: string }[])[0]!.id;

    const hidden = await app.inject({
      method: 'GET',
      url: `/v1/questions/${questionId}`,
      headers: bearer(outsiderToken),
    });
    expect(hidden.statusCode).toBe(404);

    const studentRead = await app.inject({
      method: 'GET',
      url: '/v1/questions',
      headers: bearer(studentToken),
    });
    expect(studentRead.statusCode).toBe(403);

    const foreignSubject = await app.inject({
      method: 'POST',
      url: '/v1/questions',
      headers: bearer(adminToken),
      payload: questionPayload({ subjectId: otherSubjectId }),
    });
    expect(foreignSubject.statusCode).toBe(404);
  });
});

describe('builder ujian', () => {
  const examPayload = (overrides: Record<string, unknown> = {}) => ({
    academicYearId: yearId,
    termId,
    subjectId,
    title: 'PTS Matematika',
    durationMinutes: 90,
    scheduledStartAt: '2026-10-05T08:00:00+07:00',
    scheduledEndAt: '2026-10-05T10:00:00+07:00',
    ...overrides,
  });

  it('membuat ujian, menolak jadwal terlalu pendek dan semester beda tahun', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/exams',
      headers: bearer(adminToken),
      payload: examPayload(),
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ status: 'draft', title: 'PTS Matematika' });

    const tooShort = await app.inject({
      method: 'POST',
      url: '/v1/exams',
      headers: bearer(adminToken),
      payload: examPayload({
        scheduledStartAt: '2026-10-05T08:00:00+07:00',
        scheduledEndAt: '2026-10-05T08:30:00+07:00',
      }),
    });
    expect(tooShort.statusCode).toBe(400);

    const wrongTerm = await app.inject({
      method: 'POST',
      url: '/v1/exams',
      headers: bearer(adminToken),
      payload: examPayload({ academicYearId: randomUUID() }),
    });
    expect(wrongTerm.statusCode).toBe(400);
    expect(wrongTerm.json().error.code).toBe('TERM_YEAR_MISMATCH');
  });

  it('memilih soal: menolak mapel lain dan soal arsip', async () => {
    const list = await app.inject({
      method: 'GET',
      url: `/v1/exams?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const examId = (list.json().data as { id: string }[])[0]!.id;

    const questions = await app.inject({
      method: 'GET',
      url: `/v1/questions?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const questionId = (questions.json().data as { id: string }[])[0]!.id;

    const set = await app.inject({
      method: 'PUT',
      url: `/v1/exams/${examId}/questions`,
      headers: bearer(adminToken),
      payload: { ids: [questionId] },
    });
    expect(set.statusCode).toBe(200);
    expect(set.json().data.questions).toHaveLength(1);
    expect(set.json().data.questions[0]).toMatchObject({ position: 1 });

    const duplicate = await app.inject({
      method: 'PUT',
      url: `/v1/exams/${examId}/questions`,
      headers: bearer(adminToken),
      payload: { ids: [questionId, questionId] },
    });
    expect(duplicate.statusCode).toBe(400);

    const foreign = await app.inject({
      method: 'PUT',
      url: `/v1/exams/${examId}/questions`,
      headers: bearer(adminToken),
      payload: { ids: [foreignSubjectQuestionId] },
    });
    expect(foreign.statusCode).toBe(400);
    expect(foreign.json().error.code).toBe('SUBJECT_MISMATCH');

    await owner.query("update questions set status = 'archived' where id = $1", [questionId]);
    const archived = await app.inject({
      method: 'PUT',
      url: `/v1/exams/${examId}/questions`,
      headers: bearer(adminToken),
      payload: { ids: [questionId] },
    });
    expect(archived.statusCode).toBe(400);
    expect(archived.json().error.code).toBe('QUESTION_ARCHIVED');
    await owner.query("update questions set status = 'draft' where id = $1", [questionId]);
  });

  it('memilih kelas dan menolak kelas dari tahun lain', async () => {
    const list = await app.inject({
      method: 'GET',
      url: `/v1/exams?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const examId = (list.json().data as { id: string }[])[0]!.id;

    const ok = await app.inject({
      method: 'PUT',
      url: `/v1/exams/${examId}/classes`,
      headers: bearer(adminToken),
      payload: { ids: [classId] },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.classes).toHaveLength(1);

    const wrongYear = await app.inject({
      method: 'PUT',
      url: `/v1/exams/${examId}/classes`,
      headers: bearer(adminToken),
      payload: { ids: [otherYearClassId] },
    });
    expect(wrongYear.statusCode).toBe(400);
    expect(wrongYear.json().error.code).toBe('CLASS_YEAR_MISMATCH');
  });

  it('hanya boleh diubah saat draft dan disembunyikan dari siswa', async () => {
    const list = await app.inject({
      method: 'GET',
      url: `/v1/exams?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const examId = (list.json().data as { id: string }[])[0]!.id;

    const patched = await app.inject({
      method: 'PATCH',
      url: `/v1/exams/${examId}`,
      headers: bearer(adminToken),
      payload: { title: 'PTS Matematika Revisi', shuffleOptions: false },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().data.title).toBe('PTS Matematika Revisi');

    await owner.query("update exams set status = 'published' where id = $1", [examId]);
    const frozen = await app.inject({
      method: 'PATCH',
      url: `/v1/exams/${examId}`,
      headers: bearer(adminToken),
      payload: { title: 'Tidak boleh' },
    });
    expect(frozen.statusCode).toBe(409);
    expect(frozen.json().error.code).toBe('EXAM_NOT_DRAFT');
    await owner.query("update exams set status = 'draft' where id = $1", [examId]);

    const studentRead = await app.inject({
      method: 'GET',
      url: '/v1/exams',
      headers: bearer(studentToken),
    });
    expect(studentRead.statusCode).toBe(403);

    const detail = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}`,
      headers: bearer(teacherToken),
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data).toMatchObject({
      academic_year_name: '2026/2027',
      term_name: 'Ganjil',
    });
  });
});

it('menjadwalkan ulang ujian draft secara massal', async () => {
  const create = async (title: string) => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/exams',
      headers: bearer(adminToken),
      payload: {
        academicYearId: yearId,
        termId,
        subjectId,
        title,
        durationMinutes: 90,
        scheduledStartAt: '2026-10-05T08:00:00+07:00',
        scheduledEndAt: '2026-10-05T10:00:00+07:00',
      },
    });
    expect(res.statusCode).toBe(201);
    return res.json().data.id as string;
  };
  const target = await create('Reschedule Target');
  const other = await create('Reschedule Lain');

  const forbidden = await app.inject({
    method: 'POST',
    url: '/v1/exams/reschedule',
    headers: bearer(teacherToken),
    payload: { scheduledStartAt: '2027-03-01T01:00:00+00:00', durationMinutes: 90 },
  });
  expect(forbidden.statusCode).toBe(403);

  const res = await app.inject({
    method: 'POST',
    url: '/v1/exams/reschedule',
    headers: bearer(adminToken),
    payload: {
      scheduledStartAt: '2027-03-01T01:00:00+00:00',
      durationMinutes: 90,
      examIds: [target],
    },
  });
  expect(res.statusCode).toBe(200);
  expect(res.json().data).toMatchObject({ updated: 1, scheduledEndAt: '2027-03-01T02:30:00.000Z' });

  const detail = await app.inject({
    method: 'GET',
    url: `/v1/exams/${target}`,
    headers: bearer(adminToken),
  });
  expect(detail.json().data).toMatchObject({
    duration_minutes: 90,
    scheduled_start_at: '2027-03-01T01:00:00.000Z',
    scheduled_end_at: '2027-03-01T02:30:00.000Z',
  });

  const untouched = await app.inject({
    method: 'GET',
    url: `/v1/exams/${other}`,
    headers: bearer(adminToken),
  });
  expect(untouched.json().data.scheduled_start_at).not.toBe('2027-03-01T01:00:00.000Z');
  await owner.query('delete from exams where id = any($1::uuid[])', [[target, other]]);
});

describe('publish ujian', () => {
  it('menerbitkan paket, membuat peserta, dan idempoten', async () => {
    const list = await app.inject({
      method: 'GET',
      url: `/v1/exams?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const examId = (list.json().data as { id: string }[])[0]!.id;

    const questionList = await app.inject({
      method: 'GET',
      url: `/v1/questions?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const questionRef = (questionList.json().data as { id: string; version: number }[])[0]!;
    const group = await app.inject({
      method: 'POST',
      url: '/v1/question-groups',
      headers: bearer(adminToken),
      payload: {
        subjectId,
        title: 'Stimulus',
        stimulusText: 'Bacaan <b>Arab</b><script>alert(1)</script>',
        direction: 'rtl',
      },
    });
    await app.inject({
      method: 'PATCH',
      url: `/v1/questions/${questionRef.id}`,
      headers: bearer(adminToken),
      payload: { version: questionRef.version, groupId: group.json().data.id },
    });

    const first = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/publish`,
      headers: bearer(adminToken),
    });
    expect(first.statusCode).toBe(201);
    const data = first.json().data;
    expect(data).toMatchObject({ idempotent: false, version: 1, questionCount: 1 });
    expect(data.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(data.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(data.participants).toEqual({ created: 1, total: 1 });

    const pkg = await owner.query(
      'select answer_key, checksum, signature from exam_package_versions where id = $1',
      [data.versionId],
    );
    const answerKey = pkg.rows[0].answer_key as {
      questions: {
        options: { isCorrect: boolean }[];
        stimulus: { text: string; direction: string } | null;
      }[];
    };
    expect(answerKey.questions[0]!.options.some((option) => option.isCorrect)).toBe(true);
    expect(answerKey.questions[0]!.stimulus?.text).toContain('Bacaan');
    expect(answerKey.questions[0]!.stimulus?.text).not.toContain('<script');
    expect(answerKey.questions[0]!.stimulus?.direction).toBe('rtl');
    expect(pkg.rows[0].checksum).toBe(data.checksum);
    expect(pkg.rows[0].signature).toBe(data.signature);

    const again = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/publish`,
      headers: bearer(adminToken),
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().data).toMatchObject({ idempotent: true, version: 1 });
    expect(again.json().data.participants).toEqual({ created: 0, total: 1 });

    const detail = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}`,
      headers: bearer(adminToken),
    });
    expect(detail.json().data.status).toBe('published');
  });

  it('merilis hasil idempoten dan menolak non-admin/draft', async () => {
    const list = await app.inject({
      method: 'GET',
      url: `/v1/exams?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const examId = (list.json().data as { id: string; status: string }[]).find(
      (row) => row.status === 'published',
    )!.id;

    const first = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/release-results`,
      headers: bearer(adminToken),
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data.idempotent).toBe(false);
    expect(first.json().data.releasedAt).toBeTruthy();

    const again = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/release-results`,
      headers: bearer(adminToken),
    });
    expect(again.json().data.idempotent).toBe(true);
    expect(again.json().data.releasedAt).toBe(first.json().data.releasedAt);

    const teacher = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/release-results`,
      headers: bearer(teacherToken),
    });
    expect(teacher.statusCode).toBe(403);

    const draft = await app.inject({
      method: 'GET',
      url: `/v1/exams?subjectId=${subjectId}&status=draft`,
      headers: bearer(adminToken),
    });
    const draftId = (draft.json().data as { id: string; status: string }[])[0]?.id;
    if (draftId) {
      const blocked = await app.inject({
        method: 'POST',
        url: `/v1/exams/${draftId}/release-results`,
        headers: bearer(adminToken),
      });
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().error.code).toBe('EXAM_NOT_PUBLISHED');
    }
  });

  it('menolak publish tanpa soal/kelas dan oleh peran tanpa izin', async () => {
    const empty = await app.inject({
      method: 'POST',
      url: '/v1/exams',
      headers: bearer(adminToken),
      payload: {
        academicYearId: yearId,
        termId,
        subjectId,
        title: 'Ujian Kosong',
        durationMinutes: 60,
        scheduledStartAt: '2026-10-06T08:00:00+07:00',
        scheduledEndAt: '2026-10-06T09:00:00+07:00',
      },
    });
    const emptyId = empty.json().data.id as string;

    const noQuestions = await app.inject({
      method: 'POST',
      url: `/v1/exams/${emptyId}/publish`,
      headers: bearer(adminToken),
    });
    expect(noQuestions.statusCode).toBe(400);
    expect(noQuestions.json().error.code).toBe('NO_QUESTIONS');

    const questions = await app.inject({
      method: 'GET',
      url: `/v1/questions?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const questionId = (questions.json().data as { id: string }[])[0]!.id;
    await app.inject({
      method: 'PUT',
      url: `/v1/exams/${emptyId}/questions`,
      headers: bearer(adminToken),
      payload: { ids: [questionId] },
    });

    const noClasses = await app.inject({
      method: 'POST',
      url: `/v1/exams/${emptyId}/publish`,
      headers: bearer(adminToken),
    });
    expect(noClasses.statusCode).toBe(400);
    expect(noClasses.json().error.code).toBe('NO_CLASSES');

    await app.inject({
      method: 'PUT',
      url: `/v1/exams/${emptyId}/classes`,
      headers: bearer(adminToken),
      payload: { ids: [emptyClassId] },
    });
    const noParticipants = await app.inject({
      method: 'POST',
      url: `/v1/exams/${emptyId}/publish`,
      headers: bearer(adminToken),
    });
    expect(noParticipants.statusCode).toBe(400);
    expect(noParticipants.json().error.code).toBe('NO_PARTICIPANTS');

    const examList = await app.inject({
      method: 'GET',
      url: `/v1/exams?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const anyExamId = (examList.json().data as { id: string }[])[0]!.id;
    const teacherPublish = await app.inject({
      method: 'POST',
      url: `/v1/exams/${anyExamId}/publish`,
      headers: bearer(teacherToken),
    });
    expect(teacherPublish.statusCode).toBe(403);
  });

  it('menolak publish bila ada soal tanpa kunci', async () => {
    const questions = await app.inject({
      method: 'GET',
      url: `/v1/questions?subjectId=${subjectId}`,
      headers: bearer(adminToken),
    });
    const questionId = (questions.json().data as { id: string }[])[0]!.id;

    const exam = await app.inject({
      method: 'POST',
      url: '/v1/exams',
      headers: bearer(adminToken),
      payload: {
        academicYearId: yearId,
        termId,
        subjectId,
        title: 'Ujian Tanpa Kunci',
        durationMinutes: 60,
        scheduledStartAt: '2026-10-07T08:00:00+07:00',
        scheduledEndAt: '2026-10-07T09:00:00+07:00',
      },
    });
    const examId = exam.json().data.id as string;
    await app.inject({
      method: 'PUT',
      url: `/v1/exams/${examId}/questions`,
      headers: bearer(adminToken),
      payload: { ids: [questionId] },
    });
    await app.inject({
      method: 'PUT',
      url: `/v1/exams/${examId}/classes`,
      headers: bearer(adminToken),
      payload: { ids: [classId] },
    });

    await owner.query('update question_options set is_correct = false where question_id = $1', [
      questionId,
    ]);
    const blocked = await app.inject({
      method: 'POST',
      url: `/v1/exams/${examId}/publish`,
      headers: bearer(adminToken),
    });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().error.code).toBe('QUESTION_WITHOUT_KEY');

    await owner.query(
      "update question_options set is_correct = true where question_id = $1 and label = 'A'",
      [questionId],
    );
  });
});

describe('import dokumen Word', () => {
  const buildDocx = async (lines: string[]) => {
    const document = new Document({
      sections: [{ children: lines.map((text) => new Paragraph({ text })) }],
    });
    return Packer.toBuffer(document);
  };

  it('mengimpor .docx menjadi draft soal dengan kunci dan arah', async () => {
    const docx = await buildDocx([
      '1. Berapa 1 + 1?',
      'A. 2',
      'B. 3',
      'Kunci: A',
      '2. ما هو ٢ + ٢؟',
      'A. ٣',
      'B. ٤',
      'Kunci: A',
    ]);

    const res = await app.inject({
      method: 'POST',
      url: `/v1/questions/import?subjectId=${subjectId}`,
      headers: {
        ...bearer(adminToken),
        'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      payload: docx,
    });

    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ imported: 2, needsKey: 0 });

    const stored = await owner.query(
      `select q.direction, q.status, count(o.id)::int as options,
              count(*) filter (where o.is_correct)::int as correct
         from questions q join question_options o on o.question_id = q.id
        where q.id = any($1::uuid[])
        group by q.id, q.direction, q.status`,
      [data.ids],
    );
    expect(stored.rows).toHaveLength(2);
    expect(stored.rows.every((row) => row.status === 'draft' && row.options >= 2)).toBe(true);
    expect(stored.rows.some((row) => row.direction === 'rtl')).toBe(true);
    expect(stored.rows.every((row) => row.correct === 1)).toBe(true);
  });

  it('menandai soal tanpa kunci dan menolak berkas/tak berizin', async () => {
    const noKey = await buildDocx(['1. Soal tanpa kunci', 'A. Satu', 'B. Dua']);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/questions/import?subjectId=${subjectId}`,
      headers: {
        ...bearer(adminToken),
        'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      payload: noKey,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.needsKey).toBe(1);
    expect(res.json().data.warnings.length).toBeGreaterThan(0);

    const wrongType = await app.inject({
      method: 'POST',
      url: `/v1/questions/import?subjectId=${subjectId}`,
      headers: { ...bearer(adminToken), 'content-type': 'text/plain' },
      payload: Buffer.from('halo'),
    });
    expect(wrongType.statusCode).toBe(415);

    const broken = await app.inject({
      method: 'POST',
      url: `/v1/questions/import?subjectId=${subjectId}`,
      headers: {
        ...bearer(adminToken),
        'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      payload: Buffer.from('bukan docx'),
    });
    expect(broken.statusCode).toBe(400);
    expect(broken.json().error.code).toBe('PARSE_ERROR');

    const teacher = await app.inject({
      method: 'POST',
      url: `/v1/questions/import?subjectId=${subjectId}`,
      headers: {
        ...bearer(teacherToken),
        'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      payload: noKey,
    });
    expect(teacher.statusCode).toBe(403);
  });
});

describe('T4.8 — RTL, stimulus grup, opsi gambar, teks panjang', () => {
  it('menyimpan soal RTL dengan opsi bergambar dan teks panjang', async () => {
    const mediaId = (
      await owner.query(
        `insert into media_files (school_id, storage_key, mime, size_bytes, sha256)
         values ($1, $2, 'image/png', 10, 'x') returning id`,
        [schoolId, `${schoolId}/opsi-${id}.png`],
      )
    ).rows[0].id as string;

    const rtl = await app.inject({
      method: 'POST',
      url: '/v1/questions',
      headers: bearer(adminToken),
      payload: {
        subjectId,
        stemText: 'ما هو الجواب الصحيح؟',
        direction: 'rtl',
        options: [
          { label: 'A', contentText: 'الجواب الأول', isCorrect: true },
          { label: 'B', contentMediaId: mediaId, isCorrect: false },
        ],
      },
    });
    expect(rtl.statusCode).toBe(201);
    expect(rtl.json().data.direction).toBe('rtl');
    expect(rtl.json().data.options[1]).toMatchObject({ content_media_id: mediaId });

    const longText = 'ا'.repeat(2000);
    const long = await app.inject({
      method: 'POST',
      url: '/v1/questions',
      headers: bearer(adminToken),
      payload: {
        subjectId,
        stemText: 'Soal dengan opsi panjang',
        options: [
          { label: 'A', contentText: longText, isCorrect: true },
          { label: 'B', contentText: 'pendek', isCorrect: false },
        ],
      },
    });
    expect(long.statusCode).toBe(201);

    const tooLong = await app.inject({
      method: 'POST',
      url: '/v1/questions',
      headers: bearer(adminToken),
      payload: {
        subjectId,
        stemText: 'Soal dengan opsi kepanjangan',
        options: [
          { label: 'A', contentText: 'a'.repeat(2001), isCorrect: true },
          { label: 'B', contentText: 'pendek', isCorrect: false },
        ],
      },
    });
    expect(tooLong.statusCode).toBe(400);

    const groups = await app.inject({
      method: 'GET',
      url: `/v1/question-groups?subjectId=${subjectId}`,
      headers: bearer(teacherToken),
    });
    expect(groups.statusCode).toBe(200);
    const stimulus = (groups.json().data as { stimulus_text: string }[])[0]!;
    expect(stimulus.stimulus_text).toContain('Bacaan');
    expect(stimulus.stimulus_text).not.toContain('<script');
  });
});

describe('rekap hasil', () => {
  it('mengembalikan JSON, XLSX, dan PDF', async () => {
    const list = await app.inject({
      method: 'GET',
      url: `/v1/exams?subjectId=${subjectId}&status=published`,
      headers: bearer(adminToken),
    });
    const examId = (list.json().data as { id: string }[])[0]!.id;

    const json = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}/results`,
      headers: bearer(adminToken),
    });
    expect(json.statusCode).toBe(200);
    expect(json.json().data).toMatchObject({
      exam: { id: examId, title: 'PTS Matematika Revisi' },
    });
    expect(json.json().data.summary.total).toBeGreaterThanOrEqual(1);
    expect(json.json().data.rows[0]).toHaveProperty('studentName');

    const xlsx = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}/results?format=xlsx`,
      headers: bearer(adminToken),
    });
    expect(xlsx.statusCode).toBe(200);
    expect(xlsx.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(xlsx.rawPayload.subarray(0, 2).toString()).toBe('PK');

    const pdf = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}/results?format=pdf`,
      headers: bearer(adminToken),
    });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');

    const teacher = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}/results`,
      headers: bearer(teacherToken),
    });
    expect(teacher.statusCode).toBe(200);

    const student = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}/results`,
      headers: bearer(studentToken),
    });
    expect(student.statusCode).toBe(403);

    const outsider = await app.inject({
      method: 'GET',
      url: `/v1/exams/${examId}/results`,
      headers: bearer(outsiderToken),
    });
    expect(outsider.statusCode).toBe(404);
  });
});
