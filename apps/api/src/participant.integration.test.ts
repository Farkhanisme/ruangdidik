import { createHash, randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerParticipantRoutes } from './participant/routes.js';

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
const code = `Z${id}`;

const app = buildApp({ db, redis });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerParticipantRoutes(app, { pool: db, secret: SECRET });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let studentToken: string;
let teacherToken: string;
let lateStudentToken: string;
let publishedExamId: string;
let draftExamId: string;
let participantId: string;
let checksum: string;
let signature: string;

const questionId = randomUUID();
const correctOptionId = randomUUID();
const wrongOptionId = randomUUID();

const answerKey = {
  exam: { id: 'exam', title: 'ASAS Informatika' },
  classes: [],
  questions: [
    {
      id: questionId,
      position: 1,
      code: null,
      stemText: '<p>1 + 1?</p>',
      direction: 'ltr',
      groupId: null,
      stimulus: null,
      scoreWeight: 1,
      options: [
        {
          id: correctOptionId,
          label: 'A',
          contentText: '2',
          contentMediaId: null,
          isCorrect: true,
        },
        { id: wrongOptionId, label: 'B', contentText: '3', contentMediaId: null, isCorrect: false },
      ],
    },
  ],
};

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Peserta Uji', 'MTs') returning id",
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

  const studentUser = await insertUser(`peserta_${id}`);
  const teacherUser = await insertUser(`guru_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'student'), ($1, $3, 'teacher_staff')",
    [schoolId, studentUser, teacherUser],
  );

  const studentId = (
    await owner.query(
      "insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, 'Siswa Peserta', $3) returning id",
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
    "insert into questions (id, school_id, subject_id, stem_text) values ($1, $2, $3, 'Soal paket')",
    [questionId, schoolId, subjectId],
  );
  await owner.query(
    `insert into question_options (id, school_id, question_id, label, content_text, is_correct)
     values ($1, $2, $3, 'A', '2', true), ($4, $2, $3, 'B', '3', false)`,
    [correctOptionId, schoolId, questionId, wrongOptionId],
  );

  const insertExam = async (title: string, status: string, start: string, end: string) =>
    (
      await owner.query(
        `insert into exams (school_id, academic_year_id, term_id, subject_id, title, duration_minutes,
                            scheduled_start_at, scheduled_end_at, status)
         values ($1, $2, $3, $4, $5, 90, ${start}, ${end}, $6) returning id`,
        [schoolId, yearId, termId, subjectId, title, status],
      )
    ).rows[0].id as string;

  publishedExamId = await insertExam(
    'ASAS Terbit',
    'published',
    "now() - interval '10 minutes'",
    "now() + interval '90 minutes'",
  );
  draftExamId = await insertExam(
    'ASAS Draft',
    'draft',
    "now() - interval '10 minutes'",
    "now() + interval '90 minutes'",
  );

  const insertPackage = async (examId: string) => {
    const checksumValue = randomUUID().replaceAll('-', '').repeat(2).slice(0, 64);
    const signatureValue = randomUUID().replaceAll('-', '').repeat(2).slice(0, 64);
    const packageId = (
      await owner.query(
        `insert into exam_package_versions
           (school_id, exam_id, version, checksum, signature, storage_key, answer_key, question_count)
         values ($1, $2, 1, $3, $4, $5, $6, 1) returning id`,
        [schoolId, examId, checksumValue, signatureValue, `db://${examId}`, answerKey],
      )
    ).rows[0].id as string;
    return { packageId, checksumValue, signatureValue };
  };

  const published = await insertPackage(publishedExamId);
  checksum = published.checksumValue;
  signature = published.signatureValue;
  const publishedPackage = published.packageId;
  await insertPackage(draftExamId);

  const lateUser = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, 'Siswa Telat', false) returning id",
      [schoolId, `telat_${id}`, hash],
    )
  ).rows[0].id as string;
  const lateStudentId = (
    await owner.query(
      "insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, 'Siswa Telat', $3) returning id",
      [schoolId, lateUser, `qr-late-${id}`],
    )
  ).rows[0].id as string;
  await owner.query(
    `insert into exam_participants
       (school_id, exam_id, package_version_id, student_id, status, shuffle_seed,
        session_token_hash, server_deadline_at)
     values ($1, $2, $3, $4, 'started', 'seed-late', $5, now() - interval '5 minutes')`,
    [
      schoolId,
      publishedExamId,
      publishedPackage,
      lateStudentId,
      createHash('sha256').update('late-session-token-uji').digest('hex'),
    ],
  );

  participantId = (
    await owner.query(
      `insert into exam_participants (school_id, exam_id, package_version_id, student_id, status, shuffle_seed)
       values ($1, $2, $3, $4, 'invited', 'seed-abc') returning id`,
      [schoolId, publishedExamId, publishedPackage, studentId],
    )
  ).rows[0].id as string;

  const login = async (username: string) =>
    (
      await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { school: code, username, password: PASSWORD },
      })
    ).json().data.accessToken as string;

  studentToken = await login(`peserta_${id}`);
  teacherToken = await login(`guru_${id}`);
  lateStudentToken = await login(`telat_${id}`);
});

afterAll(async () => {
  const ids = [[schoolId]];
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

describe('API peserta', () => {
  it('mendaftar ujian terbit saja dan mengunduh paket tanpa kunci jawaban', async () => {
    const list = await app.inject({
      method: 'GET',
      url: '/v1/participant/exams',
      headers: bearer(studentToken),
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);
    expect(list.json().data[0]).toMatchObject({
      examId: publishedExamId,
      participantStatus: 'invited',
    });
    expect(list.json().meta.serverNow).toBeTruthy();

    const pkg = await app.inject({
      method: 'GET',
      url: `/v1/participant/exams/${publishedExamId}/package`,
      headers: bearer(studentToken),
    });
    expect(pkg.statusCode).toBe(200);
    const data = pkg.json().data;
    expect(data.package).toMatchObject({ checksum, signature, questionCount: 1 });
    expect(data.participant.shuffleSeed).toBe('seed-abc');
    expect(JSON.stringify(data)).not.toContain('isCorrect');
    expect(data.contentChecksum).toMatch(/^[0-9a-f]{64}$/);
    expect(data.contentChecksum).toBe(
      createHash('sha256')
        .update(data.raw as string)
        .digest('hex'),
    );
    expect(data.raw).not.toContain('isCorrect');

    const draft = await app.inject({
      method: 'GET',
      url: `/v1/participant/exams/${draftExamId}/package`,
      headers: bearer(studentToken),
    });
    expect(draft.statusCode).toBe(404);
  });

  it('memulai sesi: token sekali pakai, deadline dijepit jendela ujian', async () => {
    const started = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/session`,
      headers: bearer(studentToken),
    });
    expect(started.statusCode).toBe(200);
    const data = started.json().data;
    expect(data.sessionToken.length).toBeGreaterThan(20);
    expect(new Date(data.serverDeadlineAt) <= new Date(data.scheduledEndAt)).toBe(true);

    const stored = await owner.query(
      'select status, session_token_hash, server_deadline_at from exam_participants where id = $1',
      [participantId],
    );
    expect(stored.rows[0].status).toBe('started');
    expect(stored.rows[0].session_token_hash).not.toBe(data.sessionToken);
    expect(stored.rows[0].session_token_hash).toHaveLength(64);

    // Autosave: simpan sebagian jawaban tanpa mengumpulkan ujian.
    const autosave = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/answers`,
      headers: bearer(studentToken),
      payload: {
        sessionToken: data.sessionToken,
        answers: [{ questionId, selectedOptionId: correctOptionId, clientRevision: 1 }],
      },
    });
    expect(autosave.statusCode).toBe(200);
    expect(autosave.json().data).toMatchObject({ accepted: 1, alreadySubmitted: false });

    const again = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/answers`,
      headers: bearer(studentToken),
      payload: {
        sessionToken: data.sessionToken,
        answers: [{ questionId, selectedOptionId: correctOptionId, clientRevision: 1 }],
      },
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().data.accepted).toBe(1);

    const wrongToken = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/answers`,
      headers: bearer(studentToken),
      payload: {
        sessionToken: 'token-yang-salah-dan-cukup-panjang',
        answers: [],
      },
    });
    expect(wrongToken.statusCode).toBe(401);

    const saved = await owner.query(
      `select selected_option_id, last_seen_at from exam_answers a
         join exam_participants ep on ep.id = a.participant_id
        where ep.id = $1`,
      [participantId],
    );
    expect(saved.rows[0].selected_option_id).toBe(correctOptionId);
    expect(saved.rows[0].last_seen_at).not.toBeNull();
  });

  it('menolak non-siswa dan ujian yang sudah dikumpulkan', async () => {
    const teacher = await app.inject({
      method: 'GET',
      url: '/v1/participant/exams',
      headers: bearer(teacherToken),
    });
    expect(teacher.statusCode).toBe(403);
    expect(teacher.json().error.code).toBe('NOT_STUDENT');

    await owner.query("update exam_participants set status = 'submitted' where id = $1", [
      participantId,
    ]);
    const submitted = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/session`,
      headers: bearer(studentToken),
    });
    expect(submitted.statusCode).toBe(409);
    expect(submitted.json().error.code).toBe('ALREADY_SUBMITTED');

    // Pulihkan agar tes submit berikutnya bisa memulai sesi baru.
    await owner.query(
      "update exam_participants set status = 'invited', submitted_at = null, session_token_hash = null where id = $1",
      [participantId],
    );
  });

  it('menerima event integritas dan idempoten per event_uuid', async () => {
    const eventUuid = randomUUID();
    const events = [
      {
        eventUuid,
        type: 'app_background',
        occurredAt: new Date().toISOString(),
        meta: { note: 'uji' },
      },
      {
        eventUuid: randomUUID(),
        type: 'screenshot_attempt',
        occurredAt: new Date().toISOString(),
      },
    ];

    const first = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/events`,
      headers: bearer(studentToken),
      payload: { events },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json().data).toEqual({ accepted: 2, duplicates: 0 });

    const again = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/events`,
      headers: bearer(studentToken),
      payload: { events },
    });
    expect(again.json().data).toEqual({ accepted: 0, duplicates: 2 });

    const invalid = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/events`,
      headers: bearer(studentToken),
      payload: {
        events: [
          { eventUuid: randomUUID(), type: 'tidak_ada', occurredAt: new Date().toISOString() },
        ],
      },
    });
    expect(invalid.statusCode).toBe(400);

    const notParticipant = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${draftExamId}/events`,
      headers: bearer(studentToken),
      payload: { events },
    });
    expect(notParticipant.statusCode).toBe(404);

    const teacher = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/events`,
      headers: bearer(teacherToken),
      payload: { events },
    });
    expect(teacher.statusCode).toBe(403);
  });

  it('mengirim jawaban, menilai, dan idempoten', async () => {
    const started = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/session`,
      headers: bearer(studentToken),
    });
    const token = started.json().data.sessionToken as string;

    await owner.query("update exams set result_release = 'immediate' where id = $1", [
      publishedExamId,
    ]);

    const wrongToken = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/submit`,
      headers: bearer(studentToken),
      payload: { sessionToken: 'token-palsu-yang-cukup-panjang', answers: [] },
    });
    expect(wrongToken.statusCode).toBe(401);
    expect(wrongToken.json().error.code).toBe('INVALID_SESSION');

    const submitted = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/submit`,
      headers: bearer(studentToken),
      payload: {
        sessionToken: token,
        answers: [{ questionId, selectedOptionId: correctOptionId, clientRevision: 2 }],
      },
    });
    expect(submitted.statusCode).toBe(200);
    expect(submitted.json().data).toMatchObject({
      alreadySubmitted: false,
      released: true,
      score: 100,
      correctCount: 1,
      totalCount: 1,
      late: false,
    });

    const stored = await owner.query(
      'select status, score, correct_count, session_token_hash from exam_participants where id = $1',
      [participantId],
    );
    expect(stored.rows[0].status).toBe('submitted');
    expect(Number(stored.rows[0].score)).toBe(100);
    expect(stored.rows[0].session_token_hash).toBeNull();

    const answer = await owner.query(
      'select selected_option_id, client_revision, is_late from exam_answers where participant_id = $1',
      [participantId],
    );
    expect(answer.rows[0]).toMatchObject({
      selected_option_id: correctOptionId,
      client_revision: 2,
      is_late: false,
    });

    const again = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/submit`,
      headers: bearer(studentToken),
      payload: { sessionToken: token, answers: [] },
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().data).toMatchObject({ alreadySubmitted: true, score: 100 });
  });

  it('hasil mengikuti kebijakan rilis dan bisa dibuka manual', async () => {
    await owner.query(
      "update exams set result_release = 'after_window', results_released_at = null where id = $1",
      [publishedExamId],
    );
    const before = await app.inject({
      method: 'GET',
      url: `/v1/participant/exams/${publishedExamId}/result`,
      headers: bearer(studentToken),
    });
    expect(before.statusCode).toBe(200);
    expect(before.json().data).toMatchObject({ released: false, releasePolicy: 'after_window' });
    expect(before.json().data.score).toBeUndefined();

    await owner.query('update exams set results_released_at = now() where id = $1', [
      publishedExamId,
    ]);
    const after = await app.inject({
      method: 'GET',
      url: `/v1/participant/exams/${publishedExamId}/result`,
      headers: bearer(studentToken),
    });
    expect(after.statusCode).toBe(200);
    expect(after.json().data).toMatchObject({
      released: true,
      score: 100,
      correctCount: 1,
      totalCount: 1,
    });
  });

  it('kiriman setelah deadline ditandai late dan tidak dinilai', async () => {
    await owner.query(
      "update exams set result_release = 'manual', results_released_at = null where id = $1",
      [publishedExamId],
    );
    const res = await app.inject({
      method: 'POST',
      url: `/v1/participant/exams/${publishedExamId}/submit`,
      headers: bearer(lateStudentToken),
      payload: {
        sessionToken: 'late-session-token-uji',
        answers: [{ questionId, selectedOptionId: correctOptionId }],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ late: true, released: false });
    expect(res.json().data.score).toBeUndefined();

    const lateAnswers = await owner.query(
      `select a.is_late from exam_answers a
         join exam_participants p on p.id = a.participant_id
        where p.student_id in (select id from students where full_name = 'Siswa Telat')`,
    );
    expect(lateAnswers.rows.every((row) => row.is_late === true)).toBe(true);
  });
});
