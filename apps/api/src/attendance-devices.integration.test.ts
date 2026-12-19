import { randomBytes, randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { decryptDeviceSecret } from './attendance/crypto.js';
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

const SECRET = 'rahasia-uji-perangkat-yang-cukup-32';
const PASSWORD = 'kata-sandi-perangkat-123';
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

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const codeA = `J${id}`;
const codeB = `K${id}`;
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolA: string;
let schoolB: string;
let adminAToken: string;
let principalAToken: string;
let adminBToken: string;

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

const createDevice = (
  token: string,
  overrides: Partial<{ serial: string; name: string; location: string; mode: string }> = {},
) =>
  app.inject({
    method: 'POST',
    url: '/v1/devices',
    headers: bearer(token),
    payload: {
      serial: `ESP-${id}-1`,
      name: 'Gerbang 1',
      location: 'Gerbang depan',
      mode: 'qr',
      ...overrides,
    },
  });

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolA = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Perangkat A', 'MTs') returning id",
      [codeA],
    )
  ).rows[0].id;
  schoolB = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Perangkat B', 'MTs') returning id",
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

  const adminA = await insertUser(schoolA, `dev_admin_a_${id}`);
  const principalA = await insertUser(schoolA, `dev_kepsek_a_${id}`);
  const adminB = await insertUser(schoolB, `dev_admin_b_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'principal'), ($4, $5, 'school_admin')",
    [schoolA, adminA, principalA, schoolB, adminB],
  );

  adminAToken = await login(codeA, `dev_admin_a_${id}`);
  principalAToken = await login(codeA, `dev_kepsek_a_${id}`);
  adminBToken = await login(codeB, `dev_admin_b_${id}`);
});

afterAll(async () => {
  const ids = [[schoolA, schoolB]];
  await owner.query('delete from attendance_devices where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await redis.del(
    'login-ip:127.0.0.1',
    `login:127.0.0.1:${codeA}:dev_admin_a_${id}`,
    `login:127.0.0.1:${codeA}:dev_kepsek_a_${id}`,
    `login:127.0.0.1:${codeB}:dev_admin_b_${id}`,
  );
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('perangkat absensi', () => {
  it('membuat perangkat dengan secret sekali tampil dan menyimpan ciphertext AES-GCM', async () => {
    const serial = `ESP-${id}-A`;
    const created = await createDevice(adminAToken, { serial });
    expect(created.statusCode).toBe(201);
    const data = created.json().data;
    expect(data).toMatchObject({
      serial,
      name: 'Gerbang 1',
      location: 'Gerbang depan',
      mode: 'qr',
      status: 'active',
      key_version: 1,
    });
    expect(data.secret).toHaveLength(43);
    expect(data).not.toHaveProperty('secret_ciphertext');

    const stored = await owner.query(
      'select secret_ciphertext, key_version from attendance_devices where id = $1',
      [data.id],
    );
    expect(stored.rows[0].key_version).toBe(1);
    expect(stored.rows[0].secret_ciphertext.startsWith('v1:')).toBe(true);
    expect(stored.rows[0].secret_ciphertext).not.toContain(data.secret);
    expect(decryptDeviceSecret(stored.rows[0].secret_ciphertext, masterKey)).toBe(data.secret);

    const audit = await owner.query(
      "select after::text as after from audit_logs where action = 'attendance.device.created' and entity_id = $1",
      [data.id],
    );
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0].after).not.toContain(data.secret);
    expect(audit.rows[0].after).not.toContain(stored.rows[0].secret_ciphertext);

    const list = await app.inject({
      method: 'GET',
      url: '/v1/devices',
      headers: bearer(adminAToken),
    });
    expect(list.statusCode).toBe(200);
    const row = (list.json().data as Record<string, unknown>[]).find((item) => item.id === data.id);
    expect(row).toMatchObject({ serial, name: 'Gerbang 1', status: 'active' });
    expect(row).not.toHaveProperty('secret');
    expect(row).not.toHaveProperty('secret_ciphertext');
  });

  it('memperbarui metadata, status, dan merotasi kunci perangkat', async () => {
    const created = await createDevice(adminAToken, { serial: `ESP-${id}-B`, mode: 'qr' });
    expect(created.statusCode).toBe(201);
    const device = created.json().data as { id: string; secret: string };

    const patched = await app.inject({
      method: 'PATCH',
      url: `/v1/devices/${device.id}`,
      headers: bearer(adminAToken),
      payload: { name: 'Gerbang Belakang', location: 'Belakang', mode: 'hybrid' },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().data).toMatchObject({
      name: 'Gerbang Belakang',
      location: 'Belakang',
      mode: 'hybrid',
    });

    const invalidMode = await app.inject({
      method: 'PATCH',
      url: `/v1/devices/${device.id}`,
      headers: bearer(adminAToken),
      payload: { mode: 'laser' },
    });
    expect(invalidMode.statusCode).toBe(400);

    const inactive = await app.inject({
      method: 'PATCH',
      url: `/v1/devices/${device.id}/status`,
      headers: bearer(adminAToken),
      payload: { status: 'inactive' },
    });
    expect(inactive.statusCode).toBe(200);
    expect(inactive.json().data.status).toBe('inactive');

    const filtered = await app.inject({
      method: 'GET',
      url: '/v1/devices?status=inactive',
      headers: bearer(adminAToken),
    });
    expect((filtered.json().data as { id: string }[]).some((row) => row.id === device.id)).toBe(
      true,
    );

    const rotated = await app.inject({
      method: 'POST',
      url: `/v1/devices/${device.id}/rotate-key`,
      headers: bearer(adminAToken),
    });
    expect(rotated.statusCode).toBe(200);
    const rotatedData = rotated.json().data;
    expect(rotatedData.key_version).toBe(2);
    expect(rotatedData.secret).toHaveLength(43);
    expect(rotatedData.secret).not.toBe(device.secret);

    const stored = await owner.query(
      'select secret_ciphertext, key_version from attendance_devices where id = $1',
      [device.id],
    );
    expect(stored.rows[0].key_version).toBe(2);
    expect(decryptDeviceSecret(stored.rows[0].secret_ciphertext, masterKey)).toBe(
      rotatedData.secret,
    );
    const audit = await owner.query(
      "select count(*)::int as n from audit_logs where action = 'attendance.device.key_rotated' and entity_id = $1",
      [device.id],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('mengisolasi tenant, menolak serial ganda, dan membatasi izin device.manage', async () => {
    const serial = `ESP-${id}-C`;
    const created = await createDevice(adminAToken, { serial });
    expect(created.statusCode).toBe(201);
    const device = created.json().data as { id: string };

    const foreignList = await app.inject({
      method: 'GET',
      url: '/v1/devices',
      headers: bearer(adminBToken),
    });
    expect((foreignList.json().data as { id: string }[]).some((row) => row.id === device.id)).toBe(
      false,
    );

    for (const [method, url, payload] of [
      ['PATCH', `/v1/devices/${device.id}`, { name: 'Diretas' }],
      ['PATCH', `/v1/devices/${device.id}/status`, { status: 'retired' }],
      ['POST', `/v1/devices/${device.id}/rotate-key`, undefined],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        headers: bearer(adminBToken),
        ...(payload ? { payload } : {}),
      });
      expect(res.statusCode).toBe(404);
    }

    const duplicateOther = await createDevice(adminBToken, { serial });
    expect(duplicateOther.statusCode).toBe(409);
    expect(duplicateOther.json().error.code).toBe('DEVICE_SERIAL_TAKEN');

    const duplicateSame = await createDevice(adminAToken, { serial });
    expect(duplicateSame.statusCode).toBe(409);

    const forbiddenList = await app.inject({
      method: 'GET',
      url: '/v1/devices',
      headers: bearer(principalAToken),
    });
    expect(forbiddenList.statusCode).toBe(403);

    const forbiddenCreate = await createDevice(principalAToken, { serial: `ESP-${id}-D` });
    expect(forbiddenCreate.statusCode).toBe(403);

    const invalidSerial = await createDevice(adminAToken, { serial: 'serial tidak valid!' });
    expect(invalidSerial.statusCode).toBe(400);
  });
});
