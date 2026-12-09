import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabaseUrl, withTenant } from './db.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // CI menyuntik env langsung.
}

const ownerUrl = process.env.DATABASE_URL;
const appPassword = process.env.APP_RW_PASSWORD;
if (!ownerUrl || !appPassword) throw new Error('DATABASE_URL / APP_RW_PASSWORD belum diisi');

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });

const tenantA = randomUUID();
const tenantB = randomUUID();
const suffix = tenantA.replaceAll('-', '').slice(0, 7);
const codeA = `X${suffix}`;
const codeB = `Y${suffix}`;

let subjectA: string;
let yearA: string;
let termA: string;
let studentA: string;
let studentA2: string;
let examA: string;
let package1: string;
let questionA: string;
let optionA1: string;

const q = (schoolId: string, sql: string, params: unknown[] = []) =>
  withTenant(db, schoolId, async (client) => {
    const { rows } = await client.query(sql, params);
    return rows;
  });

beforeAll(async () => {
  await owner.query(
    'insert into schools (id, code, name, level) values ($1, $2, $3, $4), ($5, $6, $7, $8)',
    [tenantA, codeA, 'Ujian A', 'MTs', tenantB, codeB, 'Ujian B', 'MTs'],
  );

  const userA = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'guru_ujian', 'x', 'Guru Ujian', false) returning id",
      [tenantA],
    )
  ).rows[0].id as string;
  studentA = (
    await owner.query(
      `insert into students (school_id, user_id, full_name, qr_token)
       values ($1, $2, 'Siswa Ujian', $3) returning id`,
      [
        tenantA,
        (
          await owner.query(
            "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'siswa_ujian', 'x', 'Siswa Ujian', false) returning id",
            [tenantA],
          )
        ).rows[0].id,
        `qr-${suffix}`,
      ],
    )
  ).rows[0].id as string;

  studentA2 = (
    await owner.query(
      `insert into students (school_id, user_id, full_name, qr_token)
       values ($1, $2, 'Siswa Ujian 2', $3) returning id`,
      [
        tenantA,
        (
          await owner.query(
            "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'siswa_ujian_2', 'x', 'Siswa Ujian 2', false) returning id",
            [tenantA],
          )
        ).rows[0].id,
        `qr2-${suffix}`,
      ],
    )
  ).rows[0].id as string;

  subjectA = (
    await owner.query(
      "insert into subjects (school_id, code, name) values ($1, 'MTK', 'Matematika') returning id",
      [tenantA],
    )
  ).rows[0].id as string;
  await owner.query(
    "insert into subjects (school_id, code, name) values ($1, 'MTK', 'Matematika')",
    [tenantB],
  );

  yearA = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [tenantA],
    )
  ).rows[0].id as string;
  termA = (
    await owner.query(
      "insert into terms (school_id, academic_year_id, name, starts_on, ends_on) values ($1, $2, 'Ganjil', '2026-07-01', '2026-12-31') returning id",
      [tenantA, yearA],
    )
  ).rows[0].id as string;
  examA = (
    await q(
      tenantA,
      `insert into exams (school_id, academic_year_id, term_id, subject_id, title,
                          duration_minutes, scheduled_start_at, scheduled_end_at, created_by)
       values ($1, $2, $3, $4, 'UTS Matematika', 90, '2026-10-01 08:00+07', '2026-10-01 10:00+07', $5)
       returning id`,
      [tenantA, yearA, termA, subjectA, userA],
    )
  )[0]!.id as string;

  package1 = (
    await q(
      tenantA,
      `insert into exam_package_versions (school_id, exam_id, version, checksum, storage_key, answer_key, question_count, created_by)
       values ($1, $2, 1, 'abc', 'exams/x/v1.json', '{"answers":[]}', 1, $3) returning id`,
      [tenantA, examA, userA],
    )
  )[0]!.id as string;

  questionA = (
    await q(
      tenantA,
      `insert into questions (school_id, subject_id, stem_text, created_by)
       values ($1, $2, 'Berapa 1 + 1?', $3) returning id`,
      [tenantA, subjectA, userA],
    )
  )[0]!.id as string;

  const options = await q(
    tenantA,
    `insert into question_options (school_id, question_id, label, content_text, is_correct, sort_order)
     values ($1, $2, 'A', '2', true, 1),
            ($1, $2, 'B', '3', false, 2),
            ($1, $2, 'C', '4', false, 3),
            ($1, $2, 'D', '5', false, 4)
     returning id, label`,
    [tenantA, questionA],
  );
  optionA1 = options.find((row) => row.label === 'A')!.id as string;
});

afterAll(async () => {
  const ids = [[tenantA, tenantB]];
  await owner.query('delete from exam_answers where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_events where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_deadline_extensions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_participants where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_questions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_classes where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_package_versions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exams where school_id = any($1::uuid[])', ids);
  await owner.query('delete from question_options where school_id = any($1::uuid[])', ids);
  await owner.query('delete from questions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from question_groups where school_id = any($1::uuid[])', ids);
  await owner.query('delete from student_enrollments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from guardian_students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from guardians where school_id = any($1::uuid[])', ids);
  await owner.query('delete from classes where school_id = any($1::uuid[])', ids);
  await owner.query('delete from terms where school_id = any($1::uuid[])', ids);
  await owner.query('delete from academic_years where school_id = any($1::uuid[])', ids);
  await owner.query('delete from subjects where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await owner.end();
  await db.end();
});

describe('bank soal & ujian', () => {
  it('mengisolasi soal dan opsi antar sekolah', async () => {
    const seenByB = await q(tenantB, 'select 1 from questions');
    expect(seenByB).toHaveLength(0);

    await expect(
      withTenant(db, tenantA, (client) =>
        client.query(
          "insert into questions (school_id, subject_id, stem_text) values ($1, $2, 'Penyusup')",
          [tenantB, subjectA],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('menjaga satu kunci jawaban benar dan label unik per soal', async () => {
    await expect(
      q(
        tenantA,
        `insert into question_options (school_id, question_id, label, content_text, is_correct)
         values ($1, $2, 'E', '6', true)`,
        [tenantA, questionA],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    await expect(
      q(
        tenantA,
        `insert into question_options (school_id, question_id, label, content_text)
         values ($1, $2, 'A', 'Duplikat')`,
        [tenantA, questionA],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('menolak pasangan opsi dan soal yang tidak cocok', async () => {
    const otherQuestion = (
      await q(
        tenantA,
        "insert into questions (school_id, subject_id, stem_text) values ($1, $2, 'Soal lain') returning id",
        [tenantA, subjectA],
      )
    )[0]!.id as string;
    const otherOption = (
      await q(
        tenantA,
        `insert into question_options (school_id, question_id, label, content_text, is_correct)
         values ($1, $2, 'A', 'X', true) returning id`,
        [tenantA, otherQuestion],
      )
    )[0]!.id as string;

    const participant = await q(
      tenantA,
      `insert into exam_participants (school_id, exam_id, package_version_id, student_id)
       values ($1, $2, $3, $4) returning id`,
      [tenantA, examA, package1, studentA],
    );

    await expect(
      q(
        tenantA,
        `insert into exam_answers (school_id, participant_id, question_id, selected_option_id)
         values ($1, $2, $3, $4)`,
        [tenantA, participant[0]!.id, questionA, otherOption],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('menolak paket dari ujian lain dan jadwal terbalik', async () => {
    const examB = (
      await q(
        tenantA,
        `insert into exams (school_id, academic_year_id, term_id, subject_id, title,
                            duration_minutes, scheduled_start_at, scheduled_end_at)
         values ($1, $2, $3, $4, 'Ujian Kedua', 60, '2026-10-02 08:00+07', '2026-10-02 09:00+07')
         returning id`,
        [tenantA, yearA, termA, subjectA],
      )
    )[0]!.id as string;
    const packageB = (
      await q(
        tenantA,
        `insert into exam_package_versions (school_id, exam_id, version, checksum, storage_key, answer_key, question_count)
         values ($1, $2, 1, 'x', 'x', '{}', 1) returning id`,
        [tenantA, examB],
      )
    )[0]!.id as string;

    await expect(
      q(
        tenantA,
        `insert into exam_participants (school_id, exam_id, package_version_id, student_id)
         values ($1, $2, $3, $4)`,
        [tenantA, examA, packageB, studentA2],
      ),
    ).rejects.toMatchObject({ code: '23503' });

    await expect(
      q(
        tenantA,
        `insert into exams (school_id, academic_year_id, term_id, subject_id, title,
                            duration_minutes, scheduled_start_at, scheduled_end_at)
         values ($1, $2, $3, $4, 'Terbalik', 60, '2026-10-03 09:00+07', '2026-10-03 08:00+07')`,
        [tenantA, yearA, termA, subjectA],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('menjaga idempotensi jawaban dan event peserta', async () => {
    const participant = (
      await q(
        tenantA,
        `insert into exam_participants (school_id, exam_id, package_version_id, student_id)
         values ($1, $2, $3, $4) returning id`,
        [tenantA, examA, package1, studentA2],
      )
    )[0]!.id as string;

    const insertAnswer = () =>
      q(
        tenantA,
        `insert into exam_answers (school_id, participant_id, question_id, selected_option_id)
         values ($1, $2, $3, $4)`,
        [tenantA, participant, questionA, optionA1],
      );

    await expect(insertAnswer()).resolves.toBeTruthy();
    await expect(insertAnswer()).rejects.toMatchObject({ code: '23505' });

    const insertEvent = (eventUuid: string) =>
      q(
        tenantA,
        `insert into exam_events (school_id, participant_id, event_uuid, type, occurred_at)
         values ($1, $2, $3, 'app_background', now())`,
        [tenantA, participant, eventUuid],
      );

    const eventUuid = randomUUID();
    await expect(insertEvent(eventUuid)).resolves.toBeTruthy();
    await expect(insertEvent(eventUuid)).rejects.toMatchObject({ code: '23505' });
  });
});
