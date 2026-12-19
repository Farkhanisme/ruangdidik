import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { runAbsentJobForSchool } from './attendance/absent-job.js';
import { registerAttendanceCorrectionRoutes } from './attendance/corrections-routes.js';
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

const SECRET = 'rahasia-uji-koreksi-yang-cukup-32';
const PASSWORD = 'kata-sandi-koreksi-123';

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
const can = createCan({ pool: db, ttlSeconds: 0 });

const app = buildApp({ db, redis });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000, refresh: 1000 },
});
registerAttendanceCorrectionRoutes(app, { pool: db, secret: SECRET, can });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const codeA = `S${id}`;
const codeB = `T${id}`;
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolA: string;
let schoolB: string;
let adminA: string;
let adminB: string;
let adminAToken: string;
let principalAToken: string;
let adminBToken: string;
let studentA1: string;
let studentA2: string;
let studentB1: string;

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

const correct = (token: string, payload: Record<string, unknown>) =>
  app.inject({
    method: 'POST',
    url: '/v1/attendance/corrections',
    headers: bearer(token),
    payload,
  });

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolA = (
    await owner.query(
      "insert into schools (code, name, level, timezone) values ($1, 'Tenant Koreksi A', 'MTs', 'UTC') returning id",
      [codeA],
    )
  ).rows[0].id;
  schoolB = (
    await owner.query(
      "insert into schools (code, name, level, timezone) values ($1, 'Tenant Koreksi B', 'MTs', 'UTC') returning id",
      [codeB],
    )
  ).rows[0].id;

  const insertUser = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, hash, username],
      )
    ).rows[0].id as string;

  const insertStudent = async (school: string, suffix: string, fullName: string) => {
    const userId = await insertUser(school, `cor_siswa_${suffix}_${id}`);
    return (
      await owner.query<{ id: string }>(
        'insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, $3, $4) returning id',
        [school, userId, fullName, `qr-${id}-${suffix}`],
      )
    ).rows[0]!.id;
  };

  adminA = await insertUser(schoolA, `cor_admin_a_${id}`);
  const principalA = await insertUser(schoolA, `cor_kepsek_a_${id}`);
  adminB = await insertUser(schoolB, `cor_admin_b_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'principal'), ($4, $5, 'school_admin')",
    [schoolA, adminA, principalA, schoolB, adminB],
  );

  studentA1 = await insertStudent(schoolA, 'a1', 'Siswa A1');
  studentA2 = await insertStudent(schoolA, 'a2', 'Siswa A2');
  studentB1 = await insertStudent(schoolB, 'b1', 'Siswa B1');

  await owner.query(
    `insert into attendance_daily
       (school_id, student_id, attendance_date, status, check_in_at, source)
     values ($1, $2, '2027-04-01', 'present', '2027-04-01T06:30:00Z', 'qr')`,
    [schoolA, studentA1],
  );

  adminAToken = await login(codeA, `cor_admin_a_${id}`);
  principalAToken = await login(codeA, `cor_kepsek_a_${id}`);
  adminBToken = await login(codeB, `cor_admin_b_${id}`);
});

afterAll(async () => {
  const ids = [[schoolA, schoolB]];
  await owner.query('delete from attendance_corrections where school_id = any($1::uuid[])', ids);
  await owner.query('delete from attendance_daily where school_id = any($1::uuid[])', ids);
  await owner.query('delete from attendance_month_locks where school_id = any($1::uuid[])', ids);
  await owner.query('delete from outbox_events where school_id = any($1::uuid[])', ids);
  await owner.query('delete from students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await redis.del(
    'login-ip:127.0.0.1',
    `login:127.0.0.1:${codeA}:cor_admin_a_${id}`,
    `login:127.0.0.1:${codeA}:cor_kepsek_a_${id}`,
    `login:127.0.0.1:${codeB}:cor_admin_b_${id}`,
  );
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('koreksi absensi dan kunci bulanan', () => {
  it('mengoreksi baris yang ada, mencatat before/after, dan koreksi terakhir menang', async () => {
    const forbidden = await correct(principalAToken, {
      studentId: studentA1,
      date: '2027-04-01',
      status: 'excused',
      reason: 'Surat dokter',
    });
    expect(forbidden.statusCode).toBe(403);

    const first = await correct(adminAToken, {
      studentId: studentA1,
      date: '2027-04-01',
      status: 'excused',
      reason: 'Surat dokter',
    });
    expect(first.statusCode).toBe(201);
    expect(first.json().data.daily).toMatchObject({
      student_id: studentA1,
      attendance_date: '2027-04-01',
      status: 'excused',
      source: 'manual',
      note: 'Surat dokter',
    });
    expect(new Date(first.json().data.daily.check_in_at).toISOString()).toBe(
      '2027-04-01T06:30:00.000Z',
    );
    expect(first.json().data.correction).toMatchObject({
      old_status: 'present',
      new_status: 'excused',
      reason: 'Surat dokter',
      requested_by: adminA,
      approved_by: adminA,
    });

    const second = await correct(adminAToken, {
      studentId: studentA1,
      date: '2027-04-01',
      status: 'sick',
      reason: 'Koreksi kedua',
    });
    expect(second.statusCode).toBe(201);
    expect(second.json().data.correction).toMatchObject({
      old_status: 'excused',
      new_status: 'sick',
    });

    const corrections = await owner.query(
      `select old_status::text, new_status::text, reason
         from attendance_corrections
        where school_id = $1 and attendance_daily_id = $2
        order by created_at, old_status`,
      [schoolA, first.json().data.daily.id],
    );
    expect(corrections.rows).toEqual([
      { old_status: 'present', new_status: 'excused', reason: 'Surat dokter' },
      { old_status: 'excused', new_status: 'sick', reason: 'Koreksi kedua' },
    ]);

    const audits = await owner.query(
      "select before, after from audit_logs where school_id = $1 and action = 'attendance.corrected' order by id",
      [schoolA],
    );
    expect(audits.rowCount).toBe(2);
    expect(audits.rows[0].before).toMatchObject({ status: 'present', source: 'qr' });
    expect(audits.rows[0].after).toMatchObject({
      status: 'excused',
      source: 'manual',
      reason: 'Surat dokter',
    });

    const outbox = await owner.query(
      `select payload from outbox_events
        where school_id = $1 and type = 'attendance.recorded'
          and payload->>'origin' = 'correction'
        order by id`,
      [schoolA],
    );
    expect(outbox.rowCount).toBe(2);
    expect(outbox.rows[0].payload).toMatchObject({
      studentId: studentA1,
      attendanceDate: '2027-04-01',
      status: 'excused',
      source: 'manual',
      origin: 'correction',
    });
  });

  it('membuat baris manual bila belum ada dan menolak siswa tenant lain', async () => {
    const created = await correct(adminAToken, {
      studentId: studentA2,
      date: '2027-04-02',
      status: 'excused',
      reason: 'Izin keluarga',
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.daily).toMatchObject({
      status: 'excused',
      source: 'manual',
      check_in_at: null,
    });
    expect(created.json().data.correction.old_status).toBe('absent');

    const foreign = await correct(adminAToken, {
      studentId: studentB1,
      date: '2027-04-02',
      status: 'excused',
      reason: 'Coba lintas tenant',
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe('STUDENT_NOT_FOUND');

    const invalidStatus = await correct(adminAToken, {
      studentId: studentA2,
      date: '2027-04-02',
      status: 'bolos',
      reason: 'Status tidak valid',
    });
    expect(invalidStatus.statusCode).toBe(400);

    const invalidReason = await correct(adminAToken, {
      studentId: studentA2,
      date: '2027-04-02',
      status: 'present',
      reason: '   ',
    });
    expect(invalidReason.statusCode).toBe(400);
  });

  it('mengunci bulan, menolak koreksi/job, lalu membuka kembali dengan audit', async () => {
    const forbiddenLock = await app.inject({
      method: 'POST',
      url: '/v1/attendance/month-locks/2027-04',
      headers: bearer(principalAToken),
    });
    expect(forbiddenLock.statusCode).toBe(403);

    const locked = await app.inject({
      method: 'POST',
      url: '/v1/attendance/month-locks/2027-04',
      headers: bearer(adminAToken),
    });
    expect(locked.statusCode).toBe(201);
    expect(locked.json().data).toMatchObject({
      month: '2027-04',
      locked_by: adminA,
    });
    expect(locked.json().data.locked_by_name).toBeTruthy();

    const pinned = await owner.query(
      `select count(*)::int as n from attendance_daily
        where school_id = $1 and attendance_date >= '2027-04-01' and attendance_date < '2027-05-01' and locked`,
      [schoolA],
    );
    expect(pinned.rows[0].n).toBe(2);

    const repeatLock = await app.inject({
      method: 'POST',
      url: '/v1/attendance/month-locks/2027-04',
      headers: bearer(adminAToken),
    });
    expect(repeatLock.statusCode).toBe(200);
    const lockRows = await owner.query(
      'select count(*)::int as n from attendance_month_locks where school_id = $1',
      [schoolA],
    );
    expect(lockRows.rows[0].n).toBe(1);

    const blockedCorrection = await correct(adminAToken, {
      studentId: studentA1,
      date: '2027-04-01',
      status: 'present',
      reason: 'Setelah dikunci',
    });
    expect(blockedCorrection.statusCode).toBe(409);
    expect(blockedCorrection.json().error.code).toBe('ATTENDANCE_LOCKED');

    const skippedJob = await runAbsentJobForSchool(db, schoolA, new Date('2027-04-05T09:05:00Z'));
    expect(skippedJob).toMatchObject({
      date: '2027-04-05',
      inserted: 0,
      skipped: 'MONTH_LOCKED',
    });
    const incomplete = await owner.query(
      "select count(*)::int as n from attendance_daily where school_id = $1 and attendance_date = '2027-04-05'",
      [schoolA],
    );
    expect(incomplete.rows[0].n).toBe(0);

    const list = await app.inject({
      method: 'GET',
      url: '/v1/attendance/month-locks',
      headers: bearer(principalAToken),
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toEqual([
      expect.objectContaining({ month: '2027-04', locked_by: adminA }),
    ]);

    const foreignList = await app.inject({
      method: 'GET',
      url: '/v1/attendance/month-locks',
      headers: bearer(adminBToken),
    });
    expect(foreignList.json().data).toEqual([]);

    const forbiddenUnlock = await app.inject({
      method: 'DELETE',
      url: '/v1/attendance/month-locks/2027-04',
      headers: bearer(principalAToken),
    });
    expect(forbiddenUnlock.statusCode).toBe(403);

    const unlocked = await app.inject({
      method: 'DELETE',
      url: '/v1/attendance/month-locks/2027-04',
      headers: bearer(adminAToken),
    });
    expect(unlocked.statusCode).toBe(200);
    expect(unlocked.json().data.month).toBe('2027-04');

    const unlockAgain = await app.inject({
      method: 'DELETE',
      url: '/v1/attendance/month-locks/2027-04',
      headers: bearer(adminAToken),
    });
    expect(unlockAgain.statusCode).toBe(404);
    expect(unlockAgain.json().error.code).toBe('ATTENDANCE_MONTH_NOT_LOCKED');

    const unlockedRows = await owner.query(
      `select count(*)::int as n from attendance_daily
        where school_id = $1 and attendance_date >= '2027-04-01' and attendance_date < '2027-05-01' and locked`,
      [schoolA],
    );
    expect(unlockedRows.rows[0].n).toBe(0);

    const audit = await owner.query(
      `select action from audit_logs
        where school_id = $1 and action in ('attendance.month_locked', 'attendance.month_unlocked')
        order by id`,
      [schoolA],
    );
    expect(audit.rows).toEqual([
      { action: 'attendance.month_locked' },
      { action: 'attendance.month_unlocked' },
    ]);

    const afterUnlock = await correct(adminAToken, {
      studentId: studentA1,
      date: '2027-04-01',
      status: 'present',
      reason: 'Koreksi setelah buka kunci',
    });
    expect(afterUnlock.statusCode).toBe(201);
    expect(afterUnlock.json().data.daily.status).toBe('present');
  });
});
