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
const codeA = `S${suffix}`;
const codeB = `T${suffix}`;

let userStudent: string;
let userGuardian: string;
let yearId: string;
let classId: string;

const addStudent = (
  schoolId: string,
  userId: string,
  qrToken: string,
  fullName = 'Siswa Uji',
): Promise<string> =>
  withTenant(db, schoolId, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into students (school_id, user_id, full_name, gender, qr_token)
       values ($1, $2, $3, 'L', $4) returning id`,
      [schoolId, userId, fullName, qrToken],
    );
    return rows[0]!.id;
  });

beforeAll(async () => {
  await owner.query(
    'insert into schools (id, code, name, level) values ($1, $2, $3, $4), ($5, $6, $7, $8)',
    [tenantA, codeA, 'Siswa A', 'MTs', tenantB, codeB, 'Siswa B', 'MTs'],
  );

  userStudent = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'siswa_a', 'x', 'Siswa A', false) returning id",
      [tenantA],
    )
  ).rows[0].id;
  userGuardian = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'wali_a', 'x', 'Wali A', false) returning id",
      [tenantA],
    )
  ).rows[0].id;

  yearId = (
    await withTenant(db, tenantA, (client) =>
      client.query<{ id: string }>(
        "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
        [tenantA],
      ),
    )
  ).rows[0]!.id;
  classId = (
    await withTenant(db, tenantA, (client) =>
      client.query<{ id: string }>(
        "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, 'VII A') returning id",
        [tenantA, yearId],
      ),
    )
  ).rows[0]!.id;
});

afterAll(async () => {
  const ids = [[tenantA, tenantB]];
  await owner.query('delete from student_enrollments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from guardian_students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from guardians where school_id = any($1::uuid[])', ids);
  await owner.query('delete from students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from classes where school_id = any($1::uuid[])', ids);
  await owner.query('delete from academic_years where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await owner.end();
  await db.end();
});

describe('siswa & wali', () => {
  it('menyimpan siswa dan menyembunyikannya dari sekolah lain', async () => {
    await addStudent(tenantA, userStudent, `qr-${suffix}`);

    const visible = await withTenant(db, tenantA, async (client) => {
      const { rows } = await client.query('select 1 from students');
      return rows.length;
    });
    const hidden = await withTenant(db, tenantB, async (client) => {
      const { rows } = await client.query('select 1 from students');
      return rows.length;
    });

    expect(visible).toBe(1);
    expect(hidden).toBe(0);
  });

  it('menolak insert dengan school_id sekolah lain dan qr_token ganda', async () => {
    await expect(
      withTenant(db, tenantB, (client) =>
        client.query(
          `insert into students (school_id, user_id, full_name, qr_token)
           values ($1, $2, 'Penyusup', $3)`,
          [tenantA, userStudent, `qr-${suffix}`],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    const otherUser = (
      await owner.query(
        "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'siswa_b', 'x', 'Siswa B', false) returning id",
        [tenantB],
      )
    ).rows[0].id as string;
    // Token yang sama boleh dipakai sekolah lain; dalam satu sekolah ditolak.
    await expect(addStudent(tenantB, otherUser, `qr-${suffix}`, 'Siswa B')).resolves.toBeTruthy();
    await expect(
      addStudent(tenantA, randomUUID(), `qr-${suffix}`, 'Siswa Ganda'),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('menolak gender asing dan menjaga satu enrollment aktif per tahun', async () => {
    const studentId = (
      await withTenant(db, tenantA, (client) =>
        client.query<{ id: string }>('select id from students limit 1'),
      )
    ).rows[0]!.id;

    await expect(
      withTenant(db, tenantA, (client) =>
        client.query('update students set gender = $2 where id = $1', [studentId, 'X']),
      ),
    ).rejects.toMatchObject({ code: '23514' });

    const enroll = () =>
      withTenant(db, tenantA, (client) =>
        client.query(
          `insert into student_enrollments (school_id, student_id, class_id, academic_year_id)
           values ($1, $2, $3, $4)`,
          [tenantA, studentId, classId, yearId],
        ),
      );

    await expect(enroll()).resolves.toBeTruthy();
    await expect(enroll()).rejects.toMatchObject({ code: '23505' });

    // Setelah pindah, enrollment baru untuk tahun yang sama boleh dibuat.
    await withTenant(db, tenantA, (client) =>
      client.query("update student_enrollments set status = 'transferred'"),
    );
    await expect(enroll()).resolves.toBeTruthy();
  });

  it('menautkan wali ke banyak anak dan menolak tautan ganda', async () => {
    const extraUser = (
      await owner.query(
        "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'siswa_a2', 'x', 'Siswa A2', false) returning id",
        [tenantA],
      )
    ).rows[0].id as string;
    const extraStudent = await addStudent(tenantA, extraUser, `qr-extra-${suffix}`, 'Siswa Kedua');

    const studentIds = await withTenant(db, tenantA, async (client) => {
      const { rows } = await client.query<{ id: string }>('select id from students order by id');
      return rows.map((row) => row.id);
    });
    expect(studentIds).toHaveLength(2);
    expect(studentIds).toContain(extraStudent);
    const guardianId = await withTenant(db, tenantA, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        "insert into guardians (school_id, user_id, full_name, phone) values ($1, $2, 'Wali A', '0812') returning id",
        [tenantA, userGuardian],
      );
      return rows[0]!.id;
    });

    const link = (studentId: string) =>
      withTenant(db, tenantA, (client) =>
        client.query(
          `insert into guardian_students (school_id, guardian_id, student_id, relation, is_primary)
           values ($1, $2, $3, 'ayah', true)`,
          [tenantA, guardianId, studentId],
        ),
      );

    for (const studentId of studentIds) {
      await expect(link(studentId)).resolves.toBeTruthy();
    }
    await expect(link(studentIds[0]!)).rejects.toMatchObject({ code: '23505' });

    await expect(
      withTenant(db, tenantA, (client) =>
        client.query(
          `insert into guardian_students (school_id, guardian_id, student_id, relation)
           values ($1, $2, $3, 'paman')`,
          [tenantA, guardianId, studentIds[1]!],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
