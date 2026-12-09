import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerUserRoutes } from './identity/routes.js';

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
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword), max: 20 });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const code = `I${id}`;
const otherCode = `J${id}`;

const app = buildApp({ db, redis });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerUserRoutes(app, { pool: db, secret: SECRET });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const login = (school: string, username: string, password = PASSWORD) =>
  app.inject({ method: 'POST', url: '/v1/auth/login', payload: { school, username, password } });

const tokenOf = async (school: string, username: string) =>
  (await login(school, username)).json().data.accessToken as string;

let schoolId: string;
let otherSchoolId: string;
let adminId: string;
let staffId: string;
let outsiderId: string;

beforeAll(async () => {
  await redis.del('login-ip:127.0.0.1');
  const hash = await hashPassword(PASSWORD);

  schoolId = (
    await owner.query(
      "insert into schools (code, name, level, username_prefix) values ($1, 'Tenant Identitas', 'MTs', 'idn') returning id",
      [code],
    )
  ).rows[0].id;
  otherSchoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Lain', 'MTs') returning id",
      [otherCode],
    )
  ).rows[0].id;

  const insert = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name) values ($1, $2, $3, $4) returning id',
        [school, username, hash, `User ${username}`],
      )
    ).rows[0].id;

  adminId = await insert(schoolId, `admin_${id}`);
  staffId = await insert(schoolId, `guru_${id}`);
  outsiderId = await insert(otherSchoolId, `lain_${id}`);

  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'teacher_staff'), ($4, $5, 'school_admin')",
    [schoolId, adminId, staffId, otherSchoolId, outsiderId],
  );
  await owner.query(
    "insert into sub_role_catalog (code, name) values ('bendahara', 'Bendahara') on conflict do nothing",
  );
});

afterAll(async () => {
  const ids = [[schoolId, otherSchoolId]];
  await owner.query('delete from credential_issuances where school_id = any($1::uuid[])', ids);
  await owner.query('delete from credential_sequences where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_sub_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await owner.query("delete from sub_role_catalog where code = 'bendahara'");

  await redis.del(`login-ip:127.0.0.1`, `login:127.0.0.1:${code}:admin_${id}`);
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('POST /v1/users', () => {
  it('menerbitkan username berurutan dan password sementara sekali', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/users',
      headers: bearer(await tokenOf(code, `admin_${id}`)),
      payload: { fullName: 'Guru Pertama', role: 'teacher_staff', subRoles: ['bendahara'] },
    });

    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    expect(data.username).toBe('idn-GRU-00001');
    expect(data.temporaryPassword).toHaveLength(12);
    expect(data.mustChangePassword).toBe(true);

    const stored = await owner.query(
      'select password_hash, must_change_password from users where id = $1',
      [data.id],
    );
    expect(stored.rows[0].password_hash.startsWith('$argon2id$')).toBe(true);
    expect(stored.rows[0].password_hash).not.toContain(data.temporaryPassword);
    expect(stored.rows[0].must_change_password).toBe(true);

    const issuance = await owner.query(
      'select username, delivered_via from credential_issuances where user_id = $1',
      [data.id],
    );
    expect(issuance.rows).toEqual([{ username: 'idn-GRU-00001', delivered_via: 'ui_once' }]);

    const audit = await owner.query(
      "select count(*)::int as n from audit_logs where action = 'user.created' and entity_id = $1",
      [data.id],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('menolak non-admin dan sub-role yang tidak berlaku', async () => {
    const forbidden = await app.inject({
      method: 'POST',
      url: '/v1/users',
      headers: bearer(await tokenOf(code, `guru_${id}`)),
      payload: { fullName: 'Tidak Boleh', role: 'student' },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().error.code).toBe('FORBIDDEN');

    const adminToken = await tokenOf(code, `admin_${id}`);
    const badSubRole = await app.inject({
      method: 'POST',
      url: '/v1/users',
      headers: bearer(adminToken),
      payload: { fullName: 'Salah Sub', role: 'student', subRoles: ['bendahara'] },
    });
    expect(badSubRole.statusCode).toBe(400);
    expect(badSubRole.json().error.code).toBe('SUB_ROLE_UNKNOWN');

    const platformRole = await app.inject({
      method: 'POST',
      url: '/v1/users',
      headers: bearer(adminToken),
      payload: { fullName: 'Platform Palsu', role: 'platform_admin' },
    });
    expect(platformRole.statusCode).toBe(400);
  });

  it('50 pembuatan paralel menghasilkan username unik berurutan', async () => {
    const adminToken = await tokenOf(code, `admin_${id}`);

    const results = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        app.inject({
          method: 'POST',
          url: '/v1/users',
          headers: bearer(adminToken),
          payload: { fullName: `Siswa ${index}`, role: 'student' },
        }),
      ),
    );

    const usernames = results.map((res) => res.json().data.username as string);
    expect(results.every((res) => res.statusCode === 201)).toBe(true);
    expect(new Set(usernames).size).toBe(50);

    const numbers = usernames
      .map((username) => Number(username.split('-')[2]))
      .sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 50 }, (_, index) => index + 1));

    const duplicates = await owner.query(
      `select username from users where school_id = $1 group by username having count(*) > 1`,
      [schoolId],
    );
    expect(duplicates.rowCount).toBe(0);
  });

  it('hanya melihat pengguna sekolah sendiri', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/users',
      headers: bearer(await tokenOf(otherCode, `lain_${id}`)),
      payload: { fullName: 'Siswa Lain', role: 'student' },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().data.username).toBe(`j${id.toLowerCase()}-SIS-00001`);
  });
});

describe('POST /v1/users/:id/reset-password', () => {
  it('mengganti password, mencabut sesi, dan menandai wajib ganti', async () => {
    const adminToken = await tokenOf(code, `admin_${id}`);
    const loginStaff = await login(code, `guru_${id}`);
    expect(loginStaff.statusCode).toBe(200);

    const res = await app.inject({
      method: 'POST',
      url: `/v1/users/${staffId}/reset-password`,
      headers: bearer(adminToken),
    });

    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.username).toBe(`guru_${id}`);
    expect(data.temporaryPassword).toHaveLength(12);

    const sessions = await owner.query(
      'select revoked_at from sessions where user_id = $1 and revoked_at is null',
      [staffId],
    );
    expect(sessions.rowCount).toBe(0);

    const oldPassword = await login(code, `guru_${id}`);
    expect(oldPassword.statusCode).toBe(401);
    const newPassword = await login(code, `guru_${id}`, data.temporaryPassword);
    expect(newPassword.statusCode).toBe(200);
    expect(newPassword.json().data.user.mustChangePassword).toBe(true);
  });

  it('menolak reset akun sendiri dan pengguna sekolah lain', async () => {
    const adminToken = await tokenOf(code, `admin_${id}`);

    const self = await app.inject({
      method: 'POST',
      url: `/v1/users/${adminId}/reset-password`,
      headers: bearer(adminToken),
    });
    expect(self.statusCode).toBe(400);
    expect(self.json().error.code).toBe('CANNOT_RESET_SELF');

    const foreign = await app.inject({
      method: 'POST',
      url: `/v1/users/${outsiderId}/reset-password`,
      headers: bearer(adminToken),
    });
    expect(foreign.statusCode).toBe(404);
  });
});

describe('POST /v1/auth/change-password', () => {
  it('mengganti password sendiri, mempertahankan sesi aktif, dan melepas must_change_password', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/users',
      headers: bearer(await tokenOf(code, `admin_${id}`)),
      payload: { fullName: 'Ganti Sandi', role: 'teacher_staff' },
    });
    const createdData = created.json().data;

    const first = await login(code, createdData.username, createdData.temporaryPassword);
    const firstToken = first.json().data.accessToken;
    const second = await login(code, createdData.username, createdData.temporaryPassword);
    expect(second.statusCode).toBe(200);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/change-password',
      headers: bearer(firstToken),
      payload: {
        currentPassword: createdData.temporaryPassword,
        newPassword: 'sandi-baru-panjang-1',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ ok: true, mustChangePassword: false });

    const user = await owner.query('select must_change_password from users where id = $1', [
      createdData.id,
    ]);
    expect(user.rows[0].must_change_password).toBe(false);

    // Sesi lain dicabut, sesi yang dipakai untuk mengganti tetap hidup.
    const live = await owner.query(
      'select count(*)::int as n from sessions where user_id = $1 and revoked_at is null',
      [createdData.id],
    );
    expect(live.rows[0].n).toBe(1);

    expect(
      (await login(code, createdData.username, createdData.temporaryPassword)).statusCode,
    ).toBe(401);
    expect((await login(code, createdData.username, 'sandi-baru-panjang-1')).statusCode).toBe(200);
  });

  it('menolak password lama yang salah, password pendek, dan password = username', async () => {
    const adminToken = await tokenOf(code, `admin_${id}`);

    const wrongCurrent = await app.inject({
      method: 'POST',
      url: '/v1/auth/change-password',
      headers: bearer(adminToken),
      payload: { currentPassword: 'salah-sekali', newPassword: 'sandi-baru-panjang-1' },
    });
    expect(wrongCurrent.statusCode).toBe(401);

    const tooShort = await app.inject({
      method: 'POST',
      url: '/v1/auth/change-password',
      headers: bearer(adminToken),
      payload: { currentPassword: PASSWORD, newPassword: 'pendek' },
    });
    expect(tooShort.statusCode).toBe(400);

    const sameAsUsername = await app.inject({
      method: 'POST',
      url: '/v1/auth/change-password',
      headers: bearer(adminToken),
      payload: { currentPassword: PASSWORD, newPassword: `ADMIN_${id}` },
    });
    expect(sameAsUsername.statusCode).toBe(400);
    expect(sameAsUsername.json().error.code).toBe('PASSWORD_IS_USERNAME');
  });
});
