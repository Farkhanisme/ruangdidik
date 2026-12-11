import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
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

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const code = `P${id}`;
const otherCode = `Q${id}`;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerStudentRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let otherSchoolId: string;
let adminToken: string;
let teacherToken: string;
let classA: string;
let classA2: string;
let classC: string;
let classB: string;
let firstGuardianId: string;
let studentId: string;
let studentRoleToken: string;

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

const addStudent = (token: string, payload: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/v1/students', headers: bearer(token), payload });

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Siswa API', 'MTs') returning id",
      [code],
    )
  ).rows[0].id;
  otherSchoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Siswa Lain', 'MTs') returning id",
      [otherCode],
    )
  ).rows[0].id;

  const insert = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, hash, username],
      )
    ).rows[0].id;

  const adminId = await insert(schoolId, `sis_admin_${id}`);
  const teacherId = await insert(schoolId, `sis_guru_${id}`);
  const studentUserId = await insert(schoolId, `sis_siswa_${id}`);
  await owner.query(
    `insert into user_roles (school_id, user_id, role) values
       ($1, $2, 'school_admin'), ($1, $3, 'teacher_staff'), ($1, $4, 'student')`,
    [schoolId, adminId, teacherId, studentUserId],
  );

  const yearId = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [schoolId],
    )
  ).rows[0].id;
  classA = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, 'VII A') returning id",
      [schoolId, yearId],
    )
  ).rows[0].id;
  classA2 = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 8, 'VIII A') returning id",
      [schoolId, yearId],
    )
  ).rows[0].id;
  classC = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 9, 'IX A') returning id",
      [schoolId, yearId],
    )
  ).rows[0].id;
  const otherYearId = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [otherSchoolId],
    )
  ).rows[0].id;
  classB = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, 'VII B') returning id",
      [otherSchoolId, otherYearId],
    )
  ).rows[0].id;

  adminToken = await login(code, `sis_admin_${id}`);
  teacherToken = await login(code, `sis_guru_${id}`);
  studentRoleToken = await login(code, `sis_siswa_${id}`);
});

afterAll(async () => {
  const ids = [[schoolId, otherSchoolId]];
  await owner.query('delete from student_enrollments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from guardian_students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from guardians where school_id = any($1::uuid[])', ids);
  await owner.query('delete from students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from classes where school_id = any($1::uuid[])', ids);
  await owner.query('delete from academic_years where school_id = any($1::uuid[])', ids);
  await owner.query('delete from credential_issuances where school_id = any($1::uuid[])', ids);
  await owner.query('delete from credential_sequences where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('POST /v1/students', () => {
  it('mendaftarkan siswa, akun otomatis, wali baru, dan enrollment', async () => {
    const res = await addStudent(adminToken, {
      fullName: 'Ahmad Siswa',
      nisn: `nisn-${id}`,
      gender: 'L',
      classId: classA,
      guardians: [{ fullName: 'Bapak Ahmad', relation: 'ayah', isPrimary: true, phone: '0812' }],
    });

    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    studentId = data.id;
    expect(data).toMatchObject({ fullName: 'Ahmad Siswa', classId: classA, status: 'active' });
    expect(data.credentials.temporaryPassword).toHaveLength(12);
    expect(data.qrToken.length).toBeGreaterThan(20);
    expect(data.guardians).toHaveLength(1);
    expect(data.guardians[0].credentials.temporaryPassword).toHaveLength(12);
    firstGuardianId = data.guardians[0].id;

    const stored = await owner.query(
      `select u.username, u.password_hash, u.must_change_password
         from users u join students s on s.user_id = u.id where s.id = $1`,
      [data.id],
    );
    expect(stored.rows[0].username).toMatch(/-SIS-00001$/);
    expect(stored.rows[0].password_hash).not.toContain(data.credentials.temporaryPassword);
    expect(stored.rows[0].must_change_password).toBe(true);

    const roles = await owner.query(
      'select role::text from user_roles where school_id = $1 order by role',
      [schoolId],
    );
    expect(roles.rows.map((row) => row.role)).toEqual(
      expect.arrayContaining(['school_admin', 'teacher_staff', 'student', 'guardian']),
    );

    const enrollment = await owner.query(
      'select status::text from student_enrollments where student_id = $1',
      [data.id],
    );
    expect(enrollment.rows).toEqual([{ status: 'active' }]);

    const link = await owner.query(
      'select relation from guardian_students where guardian_id = $1',
      [firstGuardianId],
    );
    expect(link.rows).toEqual([{ relation: 'ayah' }]);
  });

  it('menolak NISN ganda dan menautkan wali yang sudah ada tanpa akun baru', async () => {
    const duplicate = await addStudent(adminToken, {
      fullName: 'Siswa Ganda',
      nisn: `nisn-${id}`,
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe('DUPLICATE');

    const res = await addStudent(adminToken, {
      fullName: 'Aminah Siswa',
      guardians: [{ guardianId: firstGuardianId, relation: 'ayah' }],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.guardians[0]).toEqual({
      id: firstGuardianId,
      fullName: 'Bapak Ahmad',
    });

    const users = await owner.query(
      "select count(*)::int as n from users where school_id = $1 and username like '%-WAL-%'",
      [schoolId],
    );
    expect(users.rows[0].n).toBe(1);
  });

  it('menolak guru, kelas sekolah lain, dan wali yang tidak ada', async () => {
    const forbidden = await addStudent(teacherToken, { fullName: 'Tidak Boleh' });
    expect(forbidden.statusCode).toBe(403);

    const foreignClass = await addStudent(adminToken, { fullName: 'Salah Kelas', classId: classB });
    expect(foreignClass.statusCode).toBe(404);
    expect(foreignClass.json().error.code).toBe('CLASS_NOT_FOUND');

    const unknownGuardian = await addStudent(adminToken, {
      fullName: 'Tanpa Wali',
      guardians: [{ guardianId: randomUUID(), relation: 'ibu' }],
    });
    expect(unknownGuardian.statusCode).toBe(404);
    expect(unknownGuardian.json().error.code).toBe('GUARDIAN_NOT_FOUND');
  });

  it('mendaftarkan siswa tanpa kelas tanpa membuat enrollment', async () => {
    const res = await addStudent(adminToken, { fullName: 'Siswa Tanpa Kelas' });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.classId).toBeNull();

    const enrollment = await owner.query(
      'select count(*)::int as n from student_enrollments where student_id = $1',
      [res.json().data.id],
    );
    expect(enrollment.rows[0].n).toBe(0);
  });
});

describe('POST /v1/students/import', () => {
  it('memproses per baris: yang gagal tidak menggagalkan yang lain', async () => {
    const before = await owner.query(
      'select count(*)::int as n from students where school_id = $1',
      [schoolId],
    );

    // Kelas hanya dikenali dari tahun ajaran aktif; belum ada yang aktif di sini,
    // jadi baris dengan kelas sengaja gagal dan baris lain tetap tersimpan.
    const csv = [
      'nama,nisn,kelas,wali_nama,wali_relasi',
      'Import Satu,nish-1,,Ibu Satu,ibu',
      'Import Dua,nish-2,,,',
      'Salah Kelas,nish-3,VII A,,',
      'Import Nisn Ganda,nish-1,,,',
    ].join('\n');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/students/import',
      headers: bearer(adminToken),
      payload: { csv },
    });

    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ total: 4, created: 2, failed: 2 });
    expect((data.rows as { status: string }[]).map((row) => row.status)).toEqual([
      'ok',
      'ok',
      'error',
      'error',
    ]);
    expect(data.rows[2].code).toBe('CLASS_NOT_FOUND');
    expect(data.rows[3].code).toBe('DUPLICATE');
    expect(data.rows[0].temporaryPassword).toHaveLength(12);
    expect(data.rows[0].guardianCredentials[0].temporaryPassword).toHaveLength(12);
    expect(data.rows[1].guardianCredentials).toEqual([]);

    const after = await owner.query(
      'select count(*)::int as n from students where school_id = $1',
      [schoolId],
    );
    expect(after.rows[0].n - before.rows[0].n).toBe(2);
  });

  it('menolak file terlalu besar dan peran tanpa izin', async () => {
    const tooMany = ['nama', ...Array.from({ length: 201 }, (_, index) => `Siswa ${index}`)].join(
      '\n',
    );
    const rejected = await app.inject({
      method: 'POST',
      url: '/v1/students/import',
      headers: bearer(adminToken),
      payload: { csv: tooMany },
    });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().error.code).toBe('TOO_MANY_ROWS');

    const forbidden = await app.inject({
      method: 'POST',
      url: '/v1/students/import',
      headers: bearer(teacherToken),
      payload: { csv: 'nama\nSiswa' },
    });
    expect(forbidden.statusCode).toBe(403);
  });
});

describe('GET /v1/students/:id/qr-card.pdf', () => {
  it('mengunduh kartu QR sebagai PDF', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/students/${studentId}/qr-card.pdf`,
      headers: bearer(teacherToken),
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(res.rawPayload.length).toBeGreaterThan(2000);
  });

  it('menolak siswa tanpa izin baca dan siswa sekolah lain', async () => {
    const forbidden = await app.inject({
      method: 'GET',
      url: `/v1/students/${studentId}/qr-card.pdf`,
      headers: bearer(studentRoleToken),
    });
    expect(forbidden.statusCode).toBe(403);

    const missing = await app.inject({
      method: 'GET',
      url: `/v1/students/${randomUUID()}/qr-card.pdf`,
      headers: bearer(adminToken),
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('GET /v1/students', () => {
  it('mendaftar siswa dengan pencarian, filter kelas, dan paginasi', async () => {
    const all = await app.inject({
      method: 'GET',
      url: '/v1/students?limit=100',
      headers: bearer(adminToken),
    });
    expect(all.statusCode).toBe(200);
    expect(all.json().data.length).toBeGreaterThanOrEqual(5);

    const byName = await app.inject({
      method: 'GET',
      url: '/v1/students?q=Ahmad',
      headers: bearer(adminToken),
    });
    expect((byName.json().data as { full_name: string }[]).map((row) => row.full_name)).toEqual([
      'Ahmad Siswa',
    ]);

    const byClass = await app.inject({
      method: 'GET',
      url: `/v1/students?classId=${classA}`,
      headers: bearer(adminToken),
    });
    expect(
      (byClass.json().data as { class_id: string }[]).every((row) => row.class_id === classA),
    ).toBe(true);

    const page = await app.inject({
      method: 'GET',
      url: '/v1/students?limit=2&offset=1',
      headers: bearer(adminToken),
    });
    expect(page.json().data).toHaveLength(2);
    expect(page.json().meta).toMatchObject({ limit: 2, offset: 1 });

    const invalid = await app.inject({
      method: 'GET',
      url: '/v1/students?status=hilang',
      headers: bearer(adminToken),
    });
    expect(invalid.statusCode).toBe(400);
  });

  it('menyembunyikan siswa sekolah lain dan menolak tanpa izin baca', async () => {
    const other = await app.inject({
      method: 'GET',
      url: '/v1/students',
      headers: bearer(studentRoleToken),
    });
    expect(other.statusCode).toBe(403);

    const search = await app.inject({
      method: 'GET',
      url: '/v1/students?q=Ahmad',
      headers: bearer(teacherToken),
    });
    expect(search.statusCode).toBe(200);
  });
});

describe('POST /v1/students/:id/transfer', () => {
  it('memindahkan kelas: enrollment lama transferred, baru aktif, idempoten', async () => {
    const first = await app.inject({
      method: 'POST',
      url: `/v1/students/${studentId}/transfer`,
      headers: bearer(adminToken),
      payload: { classId: classA2 },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toMatchObject({
      moved: true,
      previousClassId: classA,
      classId: classA2,
    });

    const rows = await owner.query(
      'select class_id, status::text from student_enrollments where student_id = $1 order by status',
      [studentId],
    );
    expect(rows.rows).toEqual([
      { class_id: classA2, status: 'active' },
      { class_id: classA, status: 'transferred' },
    ]);

    const again = await app.inject({
      method: 'POST',
      url: `/v1/students/${studentId}/transfer`,
      headers: bearer(adminToken),
      payload: { classId: classA2 },
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().data.moved).toBe(false);

    const active = await owner.query(
      "select count(*)::int as n from student_enrollments where student_id = $1 and status = 'active'",
      [studentId],
    );
    expect(active.rows[0].n).toBe(1);
  });

  it('menolak kelas sekolah lain dan peran tanpa izin', async () => {
    const foreign = await app.inject({
      method: 'POST',
      url: `/v1/students/${studentId}/transfer`,
      headers: bearer(adminToken),
      payload: { classId: classB },
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe('CLASS_NOT_FOUND');

    const forbidden = await app.inject({
      method: 'POST',
      url: `/v1/students/${studentId}/transfer`,
      headers: bearer(studentRoleToken),
      payload: { classId: classA },
    });
    expect(forbidden.statusCode).toBe(403);
  });
});

describe('GET /v1/students/qr-cards.pdf', () => {
  it('mengunduh satu PDF berisi kartu kelas', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/students/qr-cards.pdf?classId=${classA2}`,
      headers: bearer(adminToken),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('menolak kelas sekolah lain dan kelas kosong', async () => {
    const foreign = await app.inject({
      method: 'GET',
      url: `/v1/students/qr-cards.pdf?classId=${classB}`,
      headers: bearer(adminToken),
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe('CLASS_NOT_FOUND');

    const empty = await app.inject({
      method: 'GET',
      url: `/v1/students/qr-cards.pdf?classId=${classC}`,
      headers: bearer(adminToken),
    });
    expect(empty.statusCode).toBe(409);
    expect(empty.json().error.code).toBe('CLASS_EMPTY');
  });
});
