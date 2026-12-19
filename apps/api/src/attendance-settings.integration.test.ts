import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { runAbsentJobForSchool } from './attendance/absent-job.js';
import { registerAttendanceSettingsRoutes } from './attendance/settings-routes.js';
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

const SECRET = 'rahasia-uji-setelan-yang-cukup-32';
const PASSWORD = 'kata-sandi-setelan-123';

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
registerAttendanceSettingsRoutes(app, { pool: db, secret: SECRET, can });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const codeA = `P${id}`;
const codeB = `Q${id}`;
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolA: string;
let schoolB: string;
let adminAToken: string;
let principalAToken: string;
let adminBToken: string;
let studentA1: string;
let studentA2: string;
let studentA3: string;
let studentA4: string;

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolA = (
    await owner.query(
      "insert into schools (code, name, level, timezone) values ($1, 'Tenant Setelan A', 'MTs', 'UTC') returning id",
      [codeA],
    )
  ).rows[0].id;
  schoolB = (
    await owner.query(
      "insert into schools (code, name, level, timezone) values ($1, 'Tenant Setelan B', 'MTs', 'UTC') returning id",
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

  const adminA = await insertUser(schoolA, `set_admin_a_${id}`);
  const principalA = await insertUser(schoolA, `set_kepsek_a_${id}`);
  const adminB = await insertUser(schoolB, `set_admin_b_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'principal'), ($4, $5, 'school_admin')",
    [schoolA, adminA, principalA, schoolB, adminB],
  );

  const insertStudent = async (suffix: string) => {
    const userId = await insertUser(schoolA, `set_siswa_${suffix}_${id}`);
    const row = await owner.query<{ id: string }>(
      'insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, $3, $4) returning id',
      [schoolA, userId, `Siswa ${suffix}`, `qr-${id}-${suffix}`],
    );
    return row.rows[0]!.id;
  };
  studentA1 = await insertStudent('1');
  studentA2 = await insertStudent('2');
  studentA3 = await insertStudent('3');
  studentA4 = await insertStudent('4');
  await owner.query("update students set status = 'inactive' where id = $1", [studentA3]);

  adminAToken = await login(codeA, `set_admin_a_${id}`);
  principalAToken = await login(codeA, `set_kepsek_a_${id}`);
  adminBToken = await login(codeB, `set_admin_b_${id}`);
});

afterAll(async () => {
  const ids = [[schoolA, schoolB]];
  await owner.query('delete from attendance_daily where school_id = any($1::uuid[])', ids);
  await owner.query('delete from attendance_settings where school_id = any($1::uuid[])', ids);
  await owner.query('delete from calendar_days where school_id = any($1::uuid[])', ids);
  await owner.query('delete from outbox_events where school_id = any($1::uuid[])', ids);
  await owner.query('delete from students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await redis.del(
    'login-ip:127.0.0.1',
    `login:127.0.0.1:${codeA}:set_admin_a_${id}`,
    `login:127.0.0.1:${codeA}:set_kepsek_a_${id}`,
    `login:127.0.0.1:${codeB}:set_admin_b_${id}`,
  );
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('pengaturan dan kalender absensi', () => {
  it('membaca default, memperbarui pengaturan, dan memvalidasi urutan waktu', async () => {
    const defaults = await app.inject({
      method: 'GET',
      url: '/v1/attendance/settings',
      headers: bearer(adminAToken),
    });
    expect(defaults.statusCode).toBe(200);
    expect(defaults.json().data).toEqual({
      timezone: 'UTC',
      check_in_open: '06:00',
      late_after: '07:15',
      absent_after: '09:00',
      face_threshold: 0.72,
    });

    const principalRead = await app.inject({
      method: 'GET',
      url: '/v1/attendance/settings',
      headers: bearer(principalAToken),
    });
    expect(principalRead.statusCode).toBe(200);

    const updated = await app.inject({
      method: 'PATCH',
      url: '/v1/attendance/settings',
      headers: bearer(adminAToken),
      payload: {
        timezone: 'Asia/Jakarta',
        checkInOpen: '06:30',
        lateAfter: '07:30',
        absentAfter: '09:30',
        faceThreshold: 0.8,
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data).toEqual({
      timezone: 'Asia/Jakarta',
      check_in_open: '06:30',
      late_after: '07:30',
      absent_after: '09:30',
      face_threshold: 0.8,
    });

    const stored = await owner.query(
      "select name from schools where id = $1 and timezone = 'Asia/Jakarta'",
      [schoolA],
    );
    expect(stored.rowCount).toBe(1);
    const audit = await owner.query(
      "select before, after from audit_logs where school_id = $1 and action = 'attendance.settings_updated'",
      [schoolA],
    );
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0].before.timezone).toBe('UTC');
    expect(audit.rows[0].after.timezone).toBe('Asia/Jakarta');

    const invalidOrder = await app.inject({
      method: 'PATCH',
      url: '/v1/attendance/settings',
      headers: bearer(adminAToken),
      payload: { lateAfter: '05:00' },
    });
    expect(invalidOrder.statusCode).toBe(400);
    expect(invalidOrder.json().error.code).toBe('INVALID_ATTENDANCE_TIME');

    const invalidTimezone = await app.inject({
      method: 'PATCH',
      url: '/v1/attendance/settings',
      headers: bearer(adminAToken),
      payload: { timezone: 'Mars/Phobos' },
    });
    expect(invalidTimezone.statusCode).toBe(400);

    const principalWrite = await app.inject({
      method: 'PATCH',
      url: '/v1/attendance/settings',
      headers: bearer(principalAToken),
      payload: { lateAfter: '07:20' },
    });
    expect(principalWrite.statusCode).toBe(403);

    const otherTenant = await app.inject({
      method: 'GET',
      url: '/v1/attendance/settings',
      headers: bearer(adminBToken),
    });
    expect(otherTenant.json().data.timezone).toBe('UTC');
  });

  it('mengelola kalender hari sekolah, libur, dan event per tenant', async () => {
    const created = await app.inject({
      method: 'PUT',
      url: '/v1/attendance/calendar/2027-04-01',
      headers: bearer(adminAToken),
      payload: { kind: 'holiday', name: 'Libur uji' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({
      day: '2027-04-01',
      kind: 'holiday',
      name: 'Libur uji',
    });

    const updated = await app.inject({
      method: 'PUT',
      url: '/v1/attendance/calendar/2027-04-01',
      headers: bearer(adminAToken),
      payload: { kind: 'event', name: 'Rapat sekolah' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data).toMatchObject({ kind: 'event', name: 'Rapat sekolah' });

    await app.inject({
      method: 'PUT',
      url: '/v1/attendance/calendar/2027-04-02',
      headers: bearer(adminAToken),
      payload: { kind: 'holiday' },
    });

    const range = await app.inject({
      method: 'GET',
      url: '/v1/attendance/calendar?from=2027-04-01&to=2027-04-30',
      headers: bearer(principalAToken),
    });
    expect(range.statusCode).toBe(200);
    expect(range.json().data).toEqual([
      expect.objectContaining({ day: '2027-04-01', kind: 'event' }),
      expect.objectContaining({ day: '2027-04-02', kind: 'holiday' }),
    ]);

    const otherTenant = await app.inject({
      method: 'GET',
      url: '/v1/attendance/calendar?from=2027-04-01&to=2027-04-30',
      headers: bearer(adminBToken),
    });
    expect(otherTenant.json().data).toEqual([]);

    const invalidDate = await app.inject({
      method: 'PUT',
      url: '/v1/attendance/calendar/2027-02-30',
      headers: bearer(adminAToken),
      payload: { kind: 'holiday' },
    });
    expect(invalidDate.statusCode).toBe(400);

    const invalidRange = await app.inject({
      method: 'GET',
      url: '/v1/attendance/calendar?from=2027-05-01&to=2027-04-01',
      headers: bearer(principalAToken),
    });
    expect(invalidRange.statusCode).toBe(400);

    const forbidden = await app.inject({
      method: 'PUT',
      url: '/v1/attendance/calendar/2027-04-03',
      headers: bearer(principalAToken),
      payload: { kind: 'holiday' },
    });
    expect(forbidden.statusCode).toBe(403);

    const removed = await app.inject({
      method: 'DELETE',
      url: '/v1/attendance/calendar/2027-04-01',
      headers: bearer(adminAToken),
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().data.day).toBe('2027-04-01');

    const removeAgain = await app.inject({
      method: 'DELETE',
      url: '/v1/attendance/calendar/2027-04-01',
      headers: bearer(adminAToken),
    });
    expect(removeAgain.statusCode).toBe(404);
  });

  it('job absent harian menghormati jam, zona waktu, libur, siswa nonaktif, dan idempoten', async () => {
    await owner.query(
      `insert into attendance_daily
         (school_id, student_id, attendance_date, status, source)
       values ($1, $2, '2027-04-01', 'present', 'manual')`,
      [schoolA, studentA4],
    );

    const before = await runAbsentJobForSchool(db, schoolA, new Date('2027-04-01T02:00:00Z'));
    expect(before).toMatchObject({
      date: '2027-04-01',
      inserted: 0,
      skipped: 'BEFORE_ABSENT_AFTER',
    });

    const after = await runAbsentJobForSchool(db, schoolA, new Date('2027-04-01T02:31:00Z'));
    expect(after).toMatchObject({ date: '2027-04-01', inserted: 2 });

    const daily = await owner.query(
      `select student_id, status::text, source::text, note
         from attendance_daily
        where school_id = $1 and attendance_date = '2027-04-01'
        order by student_id`,
      [schoolA],
    );
    const byStudent = new Map(
      (
        daily.rows as { student_id: string; status: string; source: string; note: string | null }[]
      ).map((row) => [row.student_id, row]),
    );
    expect(byStudent.get(studentA1)).toMatchObject({ status: 'absent', source: 'system' });
    expect(byStudent.get(studentA2)).toMatchObject({ status: 'absent', source: 'system' });
    expect(byStudent.get(studentA3)).toBeUndefined();
    expect(byStudent.get(studentA4)).toMatchObject({ status: 'present', source: 'manual' });

    const outbox = await owner.query(
      `select payload from outbox_events
        where school_id = $1 and type = 'attendance.recorded' and payload->>'origin' = 'absent_job'`,
      [schoolA],
    );
    expect(outbox.rowCount).toBe(2);
    expect(outbox.rows[0].payload).toMatchObject({
      status: 'absent',
      source: 'system',
      attendanceDate: '2027-04-01',
    });

    const repeat = await runAbsentJobForSchool(db, schoolA, new Date('2027-04-01T02:31:00Z'));
    expect(repeat.inserted).toBe(0);
    const outboxAfter = await owner.query(
      `select count(*)::int as n from outbox_events
        where school_id = $1 and type = 'attendance.recorded' and payload->>'origin' = 'absent_job'`,
      [schoolA],
    );
    expect(outboxAfter.rows[0].n).toBe(2);

    await owner.query("delete from calendar_days where school_id = $1 and day = '2027-04-02'", [
      schoolA,
    ]);
    await owner.query(
      "insert into calendar_days (school_id, day, kind, name) values ($1, '2027-04-02', 'holiday', 'Libur')",
      [schoolA],
    );
    const holiday = await runAbsentJobForSchool(db, schoolA, new Date('2027-04-02T02:31:00Z'));
    expect(holiday).toMatchObject({ date: '2027-04-02', inserted: 0, skipped: 'HOLIDAY' });
    const holidayRows = await owner.query(
      "select count(*)::int as n from attendance_daily where school_id = $1 and attendance_date = '2027-04-02'",
      [schoolA],
    );
    expect(holidayRows.rows[0].n).toBe(0);

    const weekend = await runAbsentJobForSchool(db, schoolA, new Date('2027-04-03T02:31:00Z'));
    expect(weekend).toMatchObject({ date: '2027-04-03', inserted: 0, skipped: 'WEEKEND' });
  });
});
