import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { registerAcademicRoutes } from './academic/routes.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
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
const code = `N${id}`;
const otherCode = `O${id}`;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerAcademicRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let otherSchoolId: string;
let adminToken: string;
let teacherToken: string;
let studentToken: string;
let outsiderToken: string;
let teacherId: string;
let outsiderId: string;

const yearId = async () => {
  const years = await app.inject({
    method: 'GET',
    url: '/v1/academic-years',
    headers: bearer(adminToken),
  });
  return (years.json().data as { id: string }[])[0]!.id;
};

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

const createYear = (name: string, token = adminToken) =>
  app.inject({
    method: 'POST',
    url: '/v1/academic-years',
    headers: bearer(token),
    payload: { name, startsOn: '2026-07-01', endsOn: '2027-06-30' },
  });

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Akademik API', 'MTs') returning id",
      [code],
    )
  ).rows[0].id;
  otherSchoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Akademik Lain', 'MTs') returning id",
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

  const adminId = await insert(schoolId, `aka_admin_${id}`);
  teacherId = await insert(schoolId, `aka_guru_${id}`);
  const studentId = await insert(schoolId, `aka_siswa_${id}`);
  outsiderId = await insert(otherSchoolId, `aka_lain_${id}`);

  await owner.query(
    `insert into user_roles (school_id, user_id, role) values
       ($1, $2, 'school_admin'), ($1, $3, 'teacher_staff'), ($1, $4, 'student'), ($5, $6, 'school_admin')`,
    [schoolId, adminId, teacherId, studentId, otherSchoolId, outsiderId],
  );

  adminToken = await login(code, `aka_admin_${id}`);
  teacherToken = await login(code, `aka_guru_${id}`);
  studentToken = await login(code, `aka_siswa_${id}`);
  outsiderToken = await login(otherCode, `aka_lain_${id}`);
});

afterAll(async () => {
  const ids = [[schoolId, otherSchoolId]];
  await owner.query('delete from teaching_assignments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from classes where school_id = any($1::uuid[])', ids);
  await owner.query('delete from subjects where school_id = any($1::uuid[])', ids);
  await owner.query('delete from terms where school_id = any($1::uuid[])', ids);
  await owner.query('delete from academic_years where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('tahun ajaran', () => {
  it('membuat dan mendaftar tahun ajaran; guru boleh baca, siswa tidak', async () => {
    const created = await createYear('2026/2027');
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ name: '2026/2027', is_active: false });

    const list = await app.inject({
      method: 'GET',
      url: '/v1/academic-years',
      headers: bearer(adminToken),
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);

    const teacherRead = await app.inject({
      method: 'GET',
      url: '/v1/academic-years',
      headers: bearer(teacherToken),
    });
    expect(teacherRead.statusCode).toBe(200);

    const studentRead = await app.inject({
      method: 'GET',
      url: '/v1/academic-years',
      headers: bearer(studentToken),
    });
    expect(studentRead.statusCode).toBe(403);
  });

  it('menolak nama ganda, tanggal terbalik, dan peran tanpa izin tulis', async () => {
    const duplicate = await createYear('2026/2027');
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe('DUPLICATE');

    const reversed = await app.inject({
      method: 'POST',
      url: '/v1/academic-years',
      headers: bearer(adminToken),
      payload: { name: 'Terbalik', startsOn: '2027-06-30', endsOn: '2026-07-01' },
    });
    expect(reversed.statusCode).toBe(400);
    expect(reversed.json().error.code).toBe('VALIDATION_ERROR');

    const teacherWrite = await createYear('Guru Tidak Boleh', teacherToken);
    expect(teacherWrite.statusCode).toBe(403);
  });

  it('mengaktifkan satu tahun dan menonaktifkan yang lain', async () => {
    const next = await createYear('2027/2028');
    const nextId = next.json().data.id as string;

    const activated = await app.inject({
      method: 'PATCH',
      url: `/v1/academic-years/${nextId}`,
      headers: bearer(adminToken),
      payload: { isActive: true },
    });
    expect(activated.statusCode).toBe(200);

    const list = await app.inject({
      method: 'GET',
      url: '/v1/academic-years',
      headers: bearer(adminToken),
    });
    const active = (list.json().data as { name: string; is_active: boolean }[]).filter(
      (row) => row.is_active,
    );
    expect(active).toHaveLength(1);
    expect(active[0]?.name).toBe('2027/2028');
  });

  it('menolak perubahan tanggal yang saling terbalik dan tahun sekolah lain', async () => {
    const created = await createYear('2028/2029');
    const yearId = created.json().data.id as string;

    const invalid = await app.inject({
      method: 'PATCH',
      url: `/v1/academic-years/${yearId}`,
      headers: bearer(adminToken),
      payload: { endsOn: '2025-01-01' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('INVALID_RANGE');

    const foreign = await app.inject({
      method: 'PATCH',
      url: `/v1/academic-years/${yearId}`,
      headers: bearer(outsiderToken),
      payload: { name: 'Dibajak' },
    });
    expect(foreign.statusCode).toBe(404);
  });
});

describe('semester', () => {
  it('membuat semester di dalam rentang tahun ajaran', async () => {
    const years = await app.inject({
      method: 'GET',
      url: '/v1/academic-years',
      headers: bearer(adminToken),
    });
    const yearId = (years.json().data as { id: string }[])[0]!.id;

    const created = await app.inject({
      method: 'POST',
      url: '/v1/terms',
      headers: bearer(adminToken),
      payload: {
        academicYearId: yearId,
        name: 'Ganjil',
        startsOn: '2026-07-01',
        endsOn: '2026-12-31',
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ name: 'Ganjil', is_active: false });

    const list = await app.inject({
      method: 'GET',
      url: `/v1/terms?academicYearId=${yearId}`,
      headers: bearer(teacherToken),
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);
    expect(list.json().meta).toMatchObject({ count: 1 });
  });

  it('menolak semester di luar tahun ajaran dan nama ganda', async () => {
    const years = await app.inject({
      method: 'GET',
      url: '/v1/academic-years',
      headers: bearer(adminToken),
    });
    const yearId = (years.json().data as { id: string }[])[0]!.id;

    const outside = await app.inject({
      method: 'POST',
      url: '/v1/terms',
      headers: bearer(adminToken),
      payload: {
        academicYearId: yearId,
        name: 'Genap',
        startsOn: '2027-01-01',
        endsOn: '2027-12-31',
      },
    });
    expect(outside.statusCode).toBe(400);
    expect(outside.json().error.code).toBe('TERM_OUTSIDE_YEAR');

    const duplicate = await app.inject({
      method: 'POST',
      url: '/v1/terms',
      headers: bearer(adminToken),
      payload: {
        academicYearId: yearId,
        name: 'Ganjil',
        startsOn: '2026-07-01',
        endsOn: '2026-12-31',
      },
    });
    expect(duplicate.statusCode).toBe(409);
  });

  it('tidak melihat semester sekolah lain', async () => {
    const list = await app.inject({
      method: 'GET',
      url: '/v1/terms',
      headers: bearer(outsiderToken),
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(0);
  });
});

describe('mapel', () => {
  it('membuat mapel dan menolak kode ganda', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/subjects',
      headers: bearer(adminToken),
      payload: { code: 'MTK', name: 'Matematika' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ code: 'MTK', is_active: true });

    const duplicate = await app.inject({
      method: 'POST',
      url: '/v1/subjects',
      headers: bearer(adminToken),
      payload: { code: 'MTK', name: 'Matematika Wajib' },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe('DUPLICATE');

    const list = await app.inject({
      method: 'GET',
      url: '/v1/subjects',
      headers: bearer(teacherToken),
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);
  });

  it('menonaktifkan mapel dan menolak penulisan oleh non-admin', async () => {
    const list = await app.inject({
      method: 'GET',
      url: '/v1/subjects',
      headers: bearer(adminToken),
    });
    const subjectId = (list.json().data as { id: string }[])[0]!.id;

    const patched = await app.inject({
      method: 'PATCH',
      url: `/v1/subjects/${subjectId}`,
      headers: bearer(adminToken),
      payload: { isActive: false },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().data.is_active).toBe(false);

    const forbidden = await app.inject({
      method: 'PATCH',
      url: `/v1/subjects/${subjectId}`,
      headers: bearer(teacherToken),
      payload: { name: 'Diubah Guru' },
    });
    expect(forbidden.statusCode).toBe(403);
  });
});

describe('kelas', () => {
  it('membuat kelas dengan wali kelas dan kapasitas', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/classes',
      headers: bearer(adminToken),
      payload: {
        academicYearId: await yearId(),
        gradeLevel: 7,
        name: 'VII A',
        homeroomTeacherId: teacherId,
        capacity: 32,
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({
      name: 'VII A',
      grade_level: 7,
      capacity: 32,
      homeroom_teacher_name: `aka_guru_${id}`,
      academic_year_name: '2026/2027',
    });

    const duplicate = await app.inject({
      method: 'POST',
      url: '/v1/classes',
      headers: bearer(adminToken),
      payload: { academicYearId: await yearId(), gradeLevel: 7, name: 'VII A' },
    });
    expect(duplicate.statusCode).toBe(409);
  });

  it('menolak guru dari sekolah lain, jenjang asing, dan edit lintas tenant', async () => {
    const foreignTeacher = await app.inject({
      method: 'POST',
      url: '/v1/classes',
      headers: bearer(adminToken),
      payload: {
        academicYearId: await yearId(),
        gradeLevel: 8,
        name: 'VIII A',
        homeroomTeacherId: outsiderId,
      },
    });
    expect(foreignTeacher.statusCode).toBe(400);
    expect(foreignTeacher.json().error.code).toBe('TEACHER_NOT_FOUND');

    const badGrade = await app.inject({
      method: 'POST',
      url: '/v1/classes',
      headers: bearer(adminToken),
      payload: { academicYearId: await yearId(), gradeLevel: 13, name: 'XIII A' },
    });
    expect(badGrade.statusCode).toBe(400);

    const classes = await app.inject({
      method: 'GET',
      url: '/v1/classes',
      headers: bearer(adminToken),
    });
    const classId = (classes.json().data as { id: string }[])[0]!.id;

    const foreign = await app.inject({
      method: 'PATCH',
      url: `/v1/classes/${classId}`,
      headers: bearer(outsiderToken),
      payload: { name: 'Dibajak' },
    });
    expect(foreign.statusCode).toBe(404);

    const cleared = await app.inject({
      method: 'PATCH',
      url: `/v1/classes/${classId}`,
      headers: bearer(adminToken),
      payload: { homeroomTeacherId: null, capacity: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().data).toMatchObject({ homeroom_teacher_id: null, capacity: null });
  });
});
