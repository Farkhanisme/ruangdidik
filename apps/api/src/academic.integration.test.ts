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
const codeA = `E${suffix}`;
const codeB = `F${suffix}`;

let teacherA: string;

const insertYear = (schoolId: string, name: string, active = false) =>
  withTenant(db, schoolId, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into academic_years (school_id, name, starts_on, ends_on, is_active)
       values ($1, $2, '2026-07-01', '2027-06-30', $3) returning id`,
      [schoolId, name, active],
    );
    return rows[0]!.id;
  });

beforeAll(async () => {
  await owner.query(
    'insert into schools (id, code, name, level) values ($1, $2, $3, $4), ($5, $6, $7, $8)',
    [tenantA, codeA, 'Akademik A', 'MTs', tenantB, codeB, 'Akademik B', 'MTs'],
  );
  teacherA = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'guru_a', 'x', 'Guru A', false) returning id",
      [tenantA],
    )
  ).rows[0].id;
});

afterAll(async () => {
  const ids = [[tenantA, tenantB]];
  await owner.query('delete from teaching_assignments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from calendar_days where school_id = any($1::uuid[])', ids);
  await owner.query('delete from classes where school_id = any($1::uuid[])', ids);
  await owner.query('delete from terms where school_id = any($1::uuid[])', ids);
  await owner.query('delete from academic_years where school_id = any($1::uuid[])', ids);
  await owner.query('delete from subjects where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await owner.end();
  await db.end();
});

describe('akademik & RLS', () => {
  it('tidak melihat data sekolah lain', async () => {
    await insertYear(tenantA, '2026/2027');

    const seenByB = await withTenant(db, tenantB, async (client) => {
      const { rows } = await client.query('select 1 from academic_years');
      return rows.length;
    });

    expect(seenByB).toBe(0);
  });

  it('menolak insert dengan school_id tenant lain', async () => {
    await expect(
      withTenant(db, tenantA, async (client) => {
        await client.query(
          `insert into academic_years (school_id, name, starts_on, ends_on)
           values ($1, 'Penyusup', '2026-07-01', '2027-06-30')`,
          [tenantB],
        );
      }),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('hanya mengizinkan satu tahun ajaran aktif per sekolah', async () => {
    await insertYear(tenantA, '2027/2028', true);

    await expect(insertYear(tenantA, '2028/2029', true)).rejects.toMatchObject({ code: '23505' });
    // Sekolah lain boleh punya tahun aktif sendiri.
    await expect(insertYear(tenantB, '2027/2028', true)).resolves.toBeTruthy();
  });

  it('nama tahun ajaran unik per sekolah, boleh sama antar sekolah', async () => {
    await expect(insertYear(tenantB, '2026/2027')).resolves.toBeTruthy();
    await expect(insertYear(tenantA, '2026/2027')).rejects.toMatchObject({ code: '23505' });
  });

  it('menolak tanggal terbalik dan jenjang kelas di luar 1–12', async () => {
    await expect(
      withTenant(db, tenantA, (client) =>
        client.query(
          `insert into academic_years (school_id, name, starts_on, ends_on)
           values ($1, 'Terbalik', '2027-06-30', '2026-07-01')`,
          [tenantA],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514' });

    await expect(
      withTenant(db, tenantA, (client) =>
        client.query(
          `insert into classes (school_id, academic_year_id, grade_level, name)
           select $1, id, 13, 'XIII A' from academic_years where school_id = $1 limit 1`,
          [tenantA],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('menjaga unik hari kalender dan penugasan mengajar per sekolah', async () => {
    const yearId = (
      await withTenant(db, tenantA, (client) =>
        client.query<{ id: string }>('select id from academic_years limit 1'),
      )
    ).rows[0]!.id;

    await withTenant(db, tenantA, (client) =>
      client.query(
        "insert into calendar_days (school_id, day, kind) values ($1, '2026-12-25', 'holiday')",
        [tenantA],
      ),
    );
    await expect(
      withTenant(db, tenantA, (client) =>
        client.query(
          "insert into calendar_days (school_id, day, kind) values ($1, '2026-12-25', 'event')",
          [tenantA],
        ),
      ),
    ).rejects.toMatchObject({ code: '23505' });

    const subjectId = await withTenant(db, tenantA, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `insert into subjects (school_id, code, name) values ($1, 'MTK', 'Matematika') returning id`,
        [tenantA],
      );
      return rows[0]!.id;
    });
    const classId = await withTenant(db, tenantA, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `insert into classes (school_id, academic_year_id, grade_level, name)
         values ($1, $2, 7, 'VII A') returning id`,
        [tenantA, yearId],
      );
      return rows[0]!.id;
    });

    const assign = () =>
      withTenant(db, tenantA, (client) =>
        client.query(
          `insert into teaching_assignments (school_id, teacher_user_id, subject_id, class_id, academic_year_id)
           values ($1, $2, $3, $4, $5)`,
          [tenantA, teacherA, subjectId, classId, yearId],
        ),
      );

    await expect(assign()).resolves.toBeTruthy();
    await expect(assign()).rejects.toMatchObject({ code: '23505' });
  });
});
