// Seed data ujian untuk load test submit (T7.1). Ops-only, tidak dipakai runtime.
// Seed:    pnpm --filter @simos/api exec tsx scripts/loadtest-seed.ts
// Bersih:  ... scripts/loadtest-seed.ts --cleanup
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { signAccessToken } from '../src/auth/tokens.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // Env boleh disuntik langsung.
}

const CODE = 'LOADTEST';
const OUT_DIR = '/tmp/simos-loadtest';
const STUDENTS = Number(process.env.LOADTEST_STUDENTS ?? 500);
const QUESTIONS = Number(process.env.LOADTEST_QUESTIONS ?? 50);

const createHashSha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const ownerUrl = process.env.DATABASE_URL;
const secret = process.env.AUTH_SECRET;
if (!ownerUrl || !secret) throw new Error('DATABASE_URL / AUTH_SECRET belum diset');
const pool = new Pool({ connectionString: ownerUrl });

async function removeSchool(schoolId: string): Promise<void> {
  const ids = [[schoolId]];
  for (const table of [
    'exam_answers',
    'exam_events',
    'exam_deadline_extensions',
    'exam_participants',
    'exam_package_versions',
    'exam_questions',
    'exam_classes',
    'exams',
    'question_options',
    'questions',
    'student_enrollments',
    'guardian_students',
    'guardians',
    'students',
    'classes',
    'terms',
    'academic_years',
    'subjects',
    'credential_issuances',
    'credential_sequences',
    'user_roles',
    'sessions',
    'audit_logs',
    'outbox_events',
    'users',
  ]) {
    await pool.query(`delete from ${table} where school_id = any($1::uuid[])`, ids);
  }
  await pool.query('delete from schools where id = $1', [schoolId]);
}

async function cleanup(): Promise<void> {
  const { rows } = await pool.query<{ id: string }>('select id from schools where code = $1', [
    CODE,
  ]);
  for (const row of rows) await removeSchool(row.id);
  console.log(JSON.stringify({ removed: rows.length }));
}

async function seed(): Promise<void> {
  await cleanup();

  const schoolId = (
    await pool.query(
      "insert into schools (code, name, level) values ($1, 'Load Test (sementara)', 'MTs') returning id",
      [CODE],
    )
  ).rows[0].id as string;
  const yearId = (
    await pool.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [schoolId],
    )
  ).rows[0].id as string;
  const termId = (
    await pool.query(
      "insert into terms (school_id, academic_year_id, name, starts_on, ends_on) values ($1, $2, 'Ganjil', '2026-07-01', '2026-12-31') returning id",
      [schoolId, yearId],
    )
  ).rows[0].id as string;
  const subjectId = (
    await pool.query(
      "insert into subjects (school_id, code, name) values ($1, 'INF', 'Informatika') returning id",
      [schoolId],
    )
  ).rows[0].id as string;
  const questions = Array.from({ length: QUESTIONS }, (_, index) => {
    const options = ['A', 'B', 'C', 'D'].map((label) => ({
      id: randomUUID(),
      label,
      contentText: `Pilihan ${label}`,
      contentMediaId: null,
      isCorrect: label === 'A',
    }));
    return {
      id: randomUUID(),
      position: index + 1,
      code: null,
      stemText: `<p>Soal load test ${index + 1}</p>`,
      direction: 'ltr' as const,
      groupId: null,
      stimulus: null,
      scoreWeight: 1,
      options,
    };
  });

  const questionValues: string[] = [];
  const optionValues: string[] = [];
  for (const question of questions) {
    questionValues.push(
      `('${question.id}', '${schoolId}', '${subjectId}', '${question.stemText.replaceAll("'", "''")}')`,
    );
    for (const option of question.options) {
      optionValues.push(
        `('${option.id}', '${schoolId}', '${question.id}', '${option.label}', '${option.contentText}', ${option.isCorrect})`,
      );
    }
  }
  await pool.query(
    `insert into questions (id, school_id, subject_id, stem_text) values ${questionValues.join(', ')}`,
  );
  await pool.query(
    `insert into question_options (id, school_id, question_id, label, content_text, is_correct)
     values ${optionValues.join(', ')}`,
  );

  const examId = (
    await pool.query(
      `insert into exams (school_id, academic_year_id, term_id, subject_id, title, duration_minutes,
                          scheduled_start_at, scheduled_end_at, status)
       values ($1, $2, $3, $4, 'Load Test Submit', 90,
               now() - interval '15 minutes', now() + interval '2 hours', 'published')
       returning id`,
      [schoolId, yearId, termId, subjectId],
    )
  ).rows[0].id as string;
  const answerKey = { exam: { id: examId, title: 'Load Test Submit' }, classes: [], questions };
  const packageId = (
    await pool.query(
      `insert into exam_package_versions
         (school_id, exam_id, version, checksum, signature, storage_key, answer_key, question_count)
       values ($1, $2, 1, $3, $4, $5, $6, $7) returning id`,
      [
        schoolId,
        examId,
        'a'.repeat(64),
        'b'.repeat(64),
        `db://loadtest/${examId}`,
        answerKey,
        QUESTIONS,
      ],
    )
  ).rows[0].id as string;

  const answers = questions.map((question) => ({
    questionId: question.id,
    selectedOptionId: question.options[0]!.id,
  }));
  const tokens: {
    examId: string;
    accessToken: string;
    sessionToken: string;
    answers: typeof answers;
  }[] = [];

  for (let index = 1; index <= STUDENTS; index += 1) {
    const userId = (
      await pool.query(
        `insert into users (school_id, username, password_hash, full_name, must_change_password)
         values ($1, $2, 'x', $3, false) returning id`,
        [schoolId, `lt-sis-${String(index).padStart(4, '0')}`, `Load Test ${index}`],
      )
    ).rows[0].id as string;
    await pool.query(
      "insert into user_roles (school_id, user_id, role) values ($1, $2, 'student')",
      [schoolId, userId],
    );
    const studentId = (
      await pool.query(
        'insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, $3, $4) returning id',
        [schoolId, userId, `Load Test ${index}`, randomUUID().replaceAll('-', '')],
      )
    ).rows[0].id as string;
    const sessionId = randomUUID();
    const sessionToken = `loadtest-${index}-${randomUUID()}`;
    await pool.query(
      `insert into exam_participants
         (school_id, exam_id, package_version_id, student_id, status, started_at,
          server_deadline_at, shuffle_seed, session_token_hash)
       values ($1, $2, $3, $4, 'started', now(), now() + interval '90 minutes', $5, $6)`,
      [schoolId, examId, packageId, studentId, `seed-${index}`, createHashSha256(sessionToken)],
    );
    await pool.query(
      `insert into sessions (id, school_id, user_id, refresh_token_hash, expires_at)
       values ($1, $2, $3, $4, now() + interval '1 day')`,
      [sessionId, schoolId, userId, randomUUID()],
    );
    tokens.push({
      examId,
      accessToken: await signAccessToken(secret, { userId, sessionId, schoolId }),
      sessionToken,
      answers,
    });
  }

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(`${OUT_DIR}/tokens.json`, JSON.stringify(tokens), 'utf8');
  console.log(
    JSON.stringify({
      school: CODE,
      examId,
      students: STUDENTS,
      questions: QUESTIONS,
      tokens: `${OUT_DIR}/tokens.json`,
    }),
  );
}

const cleanupOnly = process.argv.includes('--cleanup');
(cleanupOnly ? cleanup() : seed())
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
