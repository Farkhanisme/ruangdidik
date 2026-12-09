import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl, withTenant } from './db.js';
import { registerMediaRoutes } from './media/routes.js';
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
const code = `M${id}`;
const mediaRoot = join(tmpdir(), `simos-media-${id}`);

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerMediaRoutes(app, { pool: db, secret: SECRET, can, mediaRoot });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let schoolId: string;
let otherSchoolId: string;
let adminToken: string;
let studentToken: string;

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Media Uji', 'MTs') returning id",
      [code],
    )
  ).rows[0].id as string;
  otherSchoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Media Lain', 'MTs') returning id",
      [`N${id}`],
    )
  ).rows[0].id as string;

  const insert = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, hash, username],
      )
    ).rows[0].id as string;

  const adminId = await insert(schoolId, `media_admin_${id}`);
  const studentId = await insert(schoolId, `media_siswa_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'student')",
    [schoolId, adminId, studentId],
  );

  const login = async (username: string) =>
    (
      await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { school: code, username, password: PASSWORD },
      })
    ).json().data.accessToken as string;

  adminToken = await login(`media_admin_${id}`);
  studentToken = await login(`media_siswa_${id}`);
});

afterAll(async () => {
  const ids = [[schoolId, otherSchoolId]];
  await owner.query('delete from media_files where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await rm(mediaRoot, { recursive: true, force: true });
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('POST /v1/media', () => {
  it('menyimpan PNG valid, menulis berkas, dan mencatat baris tenant', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/media',
      headers: { ...bearer(adminToken), 'content-type': 'image/png' },
      payload: PNG,
    });

    expect(res.statusCode).toBe(201);
    const data = res.json().data as { id: string; url: string; mime: string; size: number };
    expect(data.mime).toBe('image/png');
    expect(data.size).toBe(PNG.length);
    expect(data.url).toMatch(new RegExp(`^/media/${schoolId}/[0-9a-f-]+\\.png$`));
    expect(existsSync(join(mediaRoot, data.url.replace('/media/', '')))).toBe(true);

    const stored = await owner.query(
      'select mime, size_bytes, sha256 from media_files where id = $1',
      [data.id],
    );
    expect(stored.rows[0].mime).toBe('image/png');
    expect(Number(stored.rows[0].size_bytes)).toBe(PNG.length);

    const hidden = await withTenant(db, otherSchoolId, async (client) => {
      const { rows } = await client.query('select 1 from media_files');
      return rows.length;
    });
    expect(hidden).toBe(0);
  });

  it('menolak tipe tak didukung, isi tidak cocok, dan peran tanpa izin', async () => {
    const wrongType = await app.inject({
      method: 'POST',
      url: '/v1/media',
      headers: { ...bearer(adminToken), 'content-type': 'text/plain' },
      payload: Buffer.from('halo'),
    });
    expect(wrongType.statusCode).toBe(415);

    const mismatch = await app.inject({
      method: 'POST',
      url: '/v1/media',
      headers: { ...bearer(adminToken), 'content-type': 'image/png' },
      payload: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
    });
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.json().error.code).toBe('MEDIA_TYPE_MISMATCH');

    const forbidden = await app.inject({
      method: 'POST',
      url: '/v1/media',
      headers: { ...bearer(studentToken), 'content-type': 'image/png' },
      payload: PNG,
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('menolak berkas lebih dari 2 MB', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/media',
      headers: { ...bearer(adminToken), 'content-type': 'image/png' },
      payload: big,
    });
    expect(res.statusCode).toBe(413);
  });
});
