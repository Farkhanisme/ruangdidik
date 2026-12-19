import { randomBytes, randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { registerAttendanceIotRoutes } from './attendance/iot-routes.js';
import { signDeviceBatch } from './attendance/protocol.js';
import { registerAttendanceRoutes } from './attendance/routes.js';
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

const SECRET = 'rahasia-uji-iot-yang-cukup-panjang-32';
const PASSWORD = 'kata-sandi-iot-123';
const masterKey = randomBytes(32);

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
registerAttendanceRoutes(app, { pool: db, secret: SECRET, can, deviceSecretKey: masterKey });
registerAttendanceIotRoutes(app, { pool: db, deviceSecretKey: masterKey });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const codeA = `M${id}`;
const codeB = `N${id}`;
const today = new Date().toISOString().slice(0, 10);
const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const at = (time: string, date = today) => `${date}T${time}Z`;

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolA: string;
let schoolB: string;
let adminAToken: string;
let adminBToken: string;
let studentA1: string;
let studentA2: string;
let studentA3: string;
let qrA1: string;
let qrA2: string;
let qrA3: string;
let qrB1: string;

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

const createDevice = async (token: string, serial: string) => {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/devices',
    headers: bearer(token),
    payload: { serial, name: `Perangkat ${serial}`, mode: 'qr' },
  });
  expect(res.statusCode).toBe(201);
  return res.json().data as { id: string; secret: string };
};

interface BatchOptions {
  timestamp?: string;
  signature?: string;
  signingSecret?: string;
  omitHeaders?: boolean;
}

const sendBatch = (
  serial: string,
  secret: string,
  events: Record<string, unknown>[],
  options: BatchOptions = {},
) => {
  const rawBody = JSON.stringify({
    deviceSerial: serial,
    batchId: randomUUID(),
    firmwareVersion: '0.1.0-test',
    events,
  });
  const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature =
    options.signature ??
    signDeviceBatch(options.signingSecret ?? secret, serial, timestamp, rawBody);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (!options.omitHeaders) {
    headers['x-device-key'] = signature;
    headers['x-device-timestamp'] = timestamp;
  }
  return app.inject({
    method: 'POST',
    url: '/v1/iot/attendance/batch',
    headers,
    payload: rawBody,
  });
};

const qrEvent = (qrToken: string, capturedAt: string, overrides: Record<string, unknown> = {}) => ({
  eventUuid: randomUUID(),
  qrToken,
  capturedAt,
  source: 'qr',
  matchScore: null,
  ...overrides,
});

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolA = (
    await owner.query(
      "insert into schools (code, name, level, timezone) values ($1, 'Tenant IoT A', 'MTs', 'UTC') returning id",
      [codeA],
    )
  ).rows[0].id;
  schoolB = (
    await owner.query(
      "insert into schools (code, name, level, timezone) values ($1, 'Tenant IoT B', 'MTs', 'UTC') returning id",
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

  const adminA = await insertUser(schoolA, `iot_admin_a_${id}`);
  const adminB = await insertUser(schoolB, `iot_admin_b_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($3, $4, 'school_admin')",
    [schoolA, adminA, schoolB, adminB],
  );

  const insertStudent = async (school: string, username: string, qrToken: string) => {
    const userId = await insertUser(school, username);
    const row = await owner.query<{ id: string }>(
      'insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, $3, $4) returning id',
      [school, userId, username, qrToken],
    );
    return row.rows[0]!.id;
  };

  qrA1 = `qr-${id}-1`;
  qrA2 = `qr-${id}-2`;
  qrA3 = `qr-${id}-3`;
  qrB1 = `qr-${id}-b`;
  studentA1 = await insertStudent(schoolA, `iot_siswa_a1_${id}`, qrA1);
  studentA2 = await insertStudent(schoolA, `iot_siswa_a2_${id}`, qrA2);
  studentA3 = await insertStudent(schoolA, `iot_siswa_a3_${id}`, qrA3);
  await insertStudent(schoolB, `iot_siswa_b1_${id}`, qrB1);

  adminAToken = await login(codeA, `iot_admin_a_${id}`);
  adminBToken = await login(codeB, `iot_admin_b_${id}`);
});

afterAll(async () => {
  const ids = [[schoolA, schoolB]];
  await owner.query('delete from attendance_events where school_id = any($1::uuid[])', ids);
  await owner.query('delete from attendance_daily where school_id = any($1::uuid[])', ids);
  await owner.query('delete from attendance_devices where school_id = any($1::uuid[])', ids);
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
    `login:127.0.0.1:${codeA}:iot_admin_a_${id}`,
    `login:127.0.0.1:${codeB}:iot_admin_b_${id}`,
  );
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('POST /v1/iot/attendance/batch', () => {
  it('menolak header hilang, timestamp basi, signature salah, dan perangkat nonaktif', async () => {
    const serial = `IOT-${id}-AUTH`;
    const device = await createDevice(adminAToken, serial);
    const events = [qrEvent(qrA1, at('06:30:00'))];

    const missing = await sendBatch(serial, device.secret, events, { omitHeaders: true });
    expect(missing.statusCode).toBe(401);
    expect(missing.json().error.code).toBe('DEVICE_AUTH_REQUIRED');

    const staleTimestamp = String(Math.floor(Date.now() / 1000) - 301);
    const stale = await sendBatch(serial, device.secret, events, { timestamp: staleTimestamp });
    expect(stale.statusCode).toBe(401);
    expect(stale.json().error.code).toBe('DEVICE_TIMESTAMP_INVALID');

    const wrongSignature = await sendBatch(serial, device.secret, events, {
      signature: '0'.repeat(64),
    });
    expect(wrongSignature.statusCode).toBe(401);
    expect(wrongSignature.json().error.code).toBe('DEVICE_UNAUTHORIZED');

    const wrongSecret = await sendBatch(serial, device.secret, events, {
      signingSecret: 'secret-yang-salah',
    });
    expect(wrongSecret.statusCode).toBe(401);

    const unknownSerial = await sendBatch(`IOT-${id}-UNKNOWN`, device.secret, events);
    expect(unknownSerial.statusCode).toBe(401);
    expect(unknownSerial.json().error.code).toBe('DEVICE_UNAUTHORIZED');

    const inactiveSerial = `IOT-${id}-OFF`;
    const inactive = await createDevice(adminAToken, inactiveSerial);
    await app.inject({
      method: 'PATCH',
      url: `/v1/devices/${inactive.id}/status`,
      headers: bearer(adminAToken),
      payload: { status: 'inactive' },
    });
    const inactiveRes = await sendBatch(inactiveSerial, inactive.secret, events);
    expect(inactiveRes.statusCode).toBe(403);
    expect(inactiveRes.json().error.code).toBe('DEVICE_INACTIVE');

    const stored = await owner.query(
      'select count(*)::int as n from attendance_events where device_id = $1',
      [inactive.id],
    );
    expect(stored.rows[0].n).toBe(0);
  });

  it('memproses scan valid, idempoten per eventUuid, dan tidak menimpa absensi QR sebelumnya', async () => {
    const serial = `IOT-${id}-MAIN`;
    const device = await createDevice(adminAToken, serial);
    const firstEvent = qrEvent(qrA1, at('06:30:00'));
    const first = await sendBatch(serial, device.secret, [firstEvent]);

    expect(first.statusCode).toBe(200);
    const firstResult = first.json().data.results[0];
    expect(firstResult).toMatchObject({
      eventUuid: firstEvent.eventUuid,
      result: 'accepted',
      attendanceStatus: 'present',
      studentName: `iot_siswa_a1_${id}`,
    });

    const eventRow = await owner.query(
      'select result, student_id from attendance_events where device_id = $1 and event_uuid = $2',
      [device.id, firstEvent.eventUuid],
    );
    expect(eventRow.rows[0]).toEqual({ result: 'accepted', student_id: studentA1 });

    const daily = await owner.query(
      'select status, source, check_in_at from attendance_daily where student_id = $1 and attendance_date = $2',
      [studentA1, today],
    );
    expect(daily.rows[0].status).toBe('present');
    expect(daily.rows[0].source).toBe('qr');
    expect(new Date(daily.rows[0].check_in_at).toISOString()).toBe(
      new Date(firstEvent.capturedAt).toISOString(),
    );

    const outbox = await owner.query(
      "select payload from outbox_events where school_id = $1 and type = 'attendance.recorded' and payload->>'eventUuid' = $2",
      [schoolA, firstEvent.eventUuid],
    );
    expect(outbox.rowCount).toBe(1);
    expect(outbox.rows[0].payload).toMatchObject({
      studentId: studentA1,
      attendanceDate: today,
      status: 'present',
      upgradedFrom: null,
    });

    const repeat = await sendBatch(serial, device.secret, [firstEvent]);
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json().data.results[0]).toMatchObject({
      eventUuid: firstEvent.eventUuid,
      result: 'duplicate',
      studentName: `iot_siswa_a1_${id}`,
    });

    const secondEvent = qrEvent(qrA1, at('07:30:00'));
    const second = await sendBatch(serial, device.secret, [secondEvent]);
    expect(second.statusCode).toBe(200);
    expect(second.json().data.results[0].result).toBe('duplicate');

    const events = await owner.query(
      'select event_uuid, result from attendance_events where device_id = $1 order by id',
      [device.id],
    );
    expect(events.rows).toEqual([
      { event_uuid: firstEvent.eventUuid, result: 'accepted' },
      { event_uuid: secondEvent.eventUuid, result: 'duplicate' },
    ]);

    const unchanged = await owner.query(
      'select check_in_at from attendance_daily where student_id = $1 and attendance_date = $2',
      [studentA1, today],
    );
    expect(new Date(unchanged.rows[0].check_in_at).toISOString()).toBe(
      new Date(firstEvent.capturedAt).toISOString(),
    );
    const outboxCount = await owner.query(
      "select count(*)::int as n from outbox_events where school_id = $1 and type = 'attendance.recorded' and payload->>'studentId' = $2",
      [schoolA, studentA1],
    );
    expect(outboxCount.rows[0].n).toBe(1);
  });

  it('meng-upgrade absen system, menjaga manual, serta menolak libur, event lama, dan non-QR', async () => {
    const serial = `IOT-${id}-EDGE`;
    const device = await createDevice(adminAToken, serial);

    await owner.query(
      `insert into attendance_daily (school_id, student_id, attendance_date, status, source)
       values ($1, $2, $3::date, 'absent', 'system'), ($1, $4, $3::date, 'present', 'manual')`,
      [schoolA, studentA2, today, studentA3],
    );

    const lateEvent = qrEvent(qrA2, at('07:30:00'));
    const manualEvent = qrEvent(qrA3, at('06:30:00'));
    const unknownEvent = qrEvent(`qr-${id}-nope`, at('06:30:00'));
    const holidayEvent = qrEvent(qrA2, at('06:30:00', tomorrow));
    const oldEvent = qrEvent(qrA1, new Date(Date.now() - 8 * 86_400_000).toISOString());
    const faceEvent = qrEvent(qrA1, at('06:30:00'), { source: 'face', matchScore: 0.9 });

    await owner.query(
      "insert into calendar_days (school_id, day, kind, name) values ($1, $2::date, 'holiday', 'Libur uji')",
      [schoolA, tomorrow],
    );

    const res = await sendBatch(serial, device.secret, [
      lateEvent,
      manualEvent,
      unknownEvent,
      holidayEvent,
      oldEvent,
      faceEvent,
    ]);
    expect(res.statusCode).toBe(200);
    const results = res.json().data.results as {
      eventUuid: string;
      result: string;
      reason?: string;
    }[];
    const byUuid = new Map(results.map((row) => [row.eventUuid, row]));

    expect(byUuid.get(lateEvent.eventUuid)).toMatchObject({
      result: 'accepted',
      attendanceStatus: 'late',
    });
    expect(byUuid.get(manualEvent.eventUuid)).toMatchObject({
      eventUuid: manualEvent.eventUuid,
      result: 'duplicate',
      studentName: `iot_siswa_a3_${id}`,
    });
    expect(byUuid.get(unknownEvent.eventUuid)).toEqual({
      eventUuid: unknownEvent.eventUuid,
      result: 'unknown',
      reason: 'QR_UNKNOWN',
    });
    expect(byUuid.get(holidayEvent.eventUuid)).toEqual({
      eventUuid: holidayEvent.eventUuid,
      result: 'rejected',
      reason: 'HOLIDAY',
    });
    expect(byUuid.get(oldEvent.eventUuid)).toEqual({
      eventUuid: oldEvent.eventUuid,
      result: 'rejected',
      reason: 'EVENT_TOO_OLD',
    });
    expect(byUuid.get(faceEvent.eventUuid)).toEqual({
      eventUuid: faceEvent.eventUuid,
      result: 'rejected',
      reason: 'SOURCE_UNSUPPORTED',
    });

    const dailyA2 = await owner.query(
      'select status, source, note from attendance_daily where student_id = $1 and attendance_date = $2',
      [studentA2, today],
    );
    expect(dailyA2.rows[0]).toMatchObject({ status: 'late', source: 'qr' });

    const dailyA3 = await owner.query(
      'select status, source from attendance_daily where student_id = $1 and attendance_date = $2',
      [studentA3, today],
    );
    expect(dailyA3.rows[0]).toEqual({ status: 'present', source: 'manual' });

    const upgradeOutbox = await owner.query(
      "select payload from outbox_events where school_id = $1 and payload->>'eventUuid' = $2",
      [schoolA, lateEvent.eventUuid],
    );
    expect(upgradeOutbox.rows[0].payload.upgradedFrom).toBe('system');

    const holidayDaily = await owner.query(
      'select count(*)::int as n from attendance_daily where student_id = $1 and attendance_date = $2',
      [studentA2, tomorrow],
    );
    expect(holidayDaily.rows[0].n).toBe(0);

    const stored = await owner.query(
      'select event_uuid, result from attendance_events where device_id = $1',
      [device.id],
    );
    const storedByUuid = new Map(
      (stored.rows as { event_uuid: string; result: string }[]).map((row) => [
        row.event_uuid,
        row.result,
      ]),
    );
    expect(storedByUuid.get(lateEvent.eventUuid)).toBe('accepted');
    expect(storedByUuid.get(manualEvent.eventUuid)).toBe('duplicate');
    expect(storedByUuid.get(unknownEvent.eventUuid)).toBe('unknown');
    expect(storedByUuid.get(holidayEvent.eventUuid)).toBe('rejected');
    expect(storedByUuid.get(oldEvent.eventUuid)).toBe('rejected');
    expect(storedByUuid.get(faceEvent.eventUuid)).toBe('rejected');
  });

  it('mengisolasi tenant dan menolak batch lebih dari 50 event', async () => {
    const serialA = `IOT-${id}-TENA`;
    const deviceA = await createDevice(adminAToken, serialA);
    const serialB = `IOT-${id}-TENB`;
    const deviceB = await createDevice(adminBToken, serialB);

    const crossTenant = await sendBatch(serialB, deviceB.secret, [qrEvent(qrA1, at('06:30:00'))]);
    expect(crossTenant.statusCode).toBe(200);
    expect(crossTenant.json().data.results[0].result).toBe('unknown');

    const storedB = await owner.query(
      'select school_id, result from attendance_events where device_id = $1',
      [deviceB.id],
    );
    expect(storedB.rows).toEqual([{ school_id: schoolB, result: 'unknown' }]);

    const events = Array.from({ length: 51 }, () => qrEvent(qrA1, at('06:30:00')));
    const tooMany = await sendBatch(serialA, deviceA.secret, events);
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.json().error.code).toBe('VALIDATION_ERROR');
  });
});
