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
const code = `K${id}`;
const otherCode = `L${id}`;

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
let classB: string;
let classEmpty: string;
let foreignClass: string;
let studentA1: { id: string; username: string; password: string };
let studentA2: { id: string; username: string; password: string };
let studentB1: { id: string; username: string; password: string };

const login = async (username: string, password: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { school: code, username, password },
  });

const loginOk = async (username: string, password: string) => {
  const res = await login(username, password);
  expect(res.statusCode).toBe(200);
  return res.json().data.accessToken as string;
};

const addStudent = async (fullName: string, classId: string) => {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/students',
    headers: bearer(adminToken),
    payload: { fullName, classId },
  });
  expect(res.statusCode).toBe(201);
  const data = res.json().data;
  return {
    id: data.id as string,
    username: data.credentials.username as string,
    password: data.credentials.temporaryPassword as string,
  };
};

const exportCredentials = (classId: string, token = adminToken) =>
  app.inject({
    method: 'POST',
    url: '/v1/students/credentials/export',
    headers: bearer(token),
    payload: { classId },
  });

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Kredensial', 'MTs') returning id",
      [code],
    )
  ).rows[0].id as string;
  otherSchoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Kredensial Lain', 'MTs') returning id",
      [otherCode],
    )
  ).rows[0].id as string;

  const insertUser = async (school: string, username: string, role: string) => {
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
  await insertUser(schoolId, `kred_admin_${id}`, 'school_admin');
  await insertUser(schoolId, `kred_guru_${id}`, 'teacher_staff');

  const yearId = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [schoolId],
    )
  ).rows[0].id as string;
  const addClass = async (year: string, school: string, name: string, grade: number) =>
    (
      await owner.query(
        'insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, $3, $4) returning id',
        [school, year, grade, name],
      )
    ).rows[0].id as string;
  classA = await addClass(yearId, schoolId, '7A', 7);
  classB = await addClass(yearId, schoolId, '7B', 7);
  classEmpty = await addClass(yearId, schoolId, '7C', 7);
  const otherYearId = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [otherSchoolId],
    )
  ).rows[0].id as string;
  foreignClass = await addClass(otherYearId, otherSchoolId, '7X', 7);

  adminToken = await loginOk(`kred_admin_${id}`, PASSWORD);
  teacherToken = await loginOk(`kred_guru_${id}`, PASSWORD);
  studentA1 = await addStudent('Siswa A1', classA);
  studentA2 = await addStudent('Siswa A2', classA);
  studentB1 = await addStudent('Siswa B1', classB);
});

afterAll(async () => {
  const ids = [[schoolId, otherSchoolId]];
  await owner.query('delete from student_enrollments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from guardian_students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from guardians where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_answers where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_events where school_id = any($1::uuid[])', ids);
  await owner.query('delete from exam_participants where school_id = any($1::uuid[])', ids);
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

describe('POST /v1/students/credentials/export', () => {
  it('menolak guru, kelas kosong, dan kelas sekolah lain', async () => {
    const forbidden = await exportCredentials(classA, teacherToken);
    expect(forbidden.statusCode).toBe(403);

    const empty = await exportCredentials(classEmpty);
    expect(empty.statusCode).toBe(409);
    expect(empty.json().error.code).toBe('CLASS_EMPTY');

    const foreign = await exportCredentials(foreignClass);
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe('CLASS_NOT_FOUND');
  });

  it('mereset password satu kelas, mencabut sesi, dan mencatat audit', async () => {
    const oldToken = await loginOk(studentA1.username, studentA1.password);
    const oldSessionId = (
      await owner.query(
        `select s.id from sessions s join students st on st.user_id = s.user_id
          where st.id = $1 order by s.created_at desc limit 1`,
        [studentA1.id],
      )
    ).rows[0].id as string;

    const res = await exportCredentials(classA);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const data = res.json().data;
    expect(data.count).toBe(2);
    expect(data.className).toBe('7A');
    expect(data.rows.map((row: { fullName: string }) => row.fullName).sort()).toEqual([
      'Siswa A1',
      'Siswa A2',
    ]);
    expect(data.rows[0].temporaryPassword).toHaveLength(12);

    // Password lama tidak berlaku; password baru bisa dipakai.
    expect((await login(studentA1.username, studentA1.password)).statusCode).toBe(401);
    await loginOk(studentA1.username, data.rows[0].temporaryPassword);
    studentA1.password = data.rows[0].temporaryPassword;
    studentA2.password = data.rows[1].temporaryPassword;

    // Sesi lama dicabut.
    const session = await owner.query('select revoked_at from sessions where id = $1', [
      oldSessionId,
    ]);
    expect(session.rows[0]?.revoked_at).not.toBeNull();

    // Kelas lain tidak tersentuh.
    await loginOk(studentB1.username, studentB1.password);

    const issuances = await owner.query(
      `select count(*)::int as n from credential_issuances ci
         join students st on st.user_id = ci.user_id where st.id = $1`,
      [studentA1.id],
    );
    expect(issuances.rows[0].n).toBe(2);
    const audit = await owner.query(
      "select count(*)::int as n from audit_logs where school_id = $1 and action = 'student.credentials_exported'",
      [schoolId],
    );
    expect(audit.rows[0].n).toBe(1);

    // Token lama milik siswa yang direset sudah tidak berlaku.
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(oldToken) });
    expect(me.statusCode).toBe(401);
  });

  it('unduhan kedua menghasilkan password berbeda', async () => {
    const first = studentA1.password;
    const res = await exportCredentials(classA);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.rows[0].temporaryPassword).not.toBe(first);
    expect((await login(studentA1.username, first)).statusCode).toBe(401);
    studentA1.password = data.rows[0].temporaryPassword;
    await loginOk(studentA1.username, studentA1.password);
  });
});
