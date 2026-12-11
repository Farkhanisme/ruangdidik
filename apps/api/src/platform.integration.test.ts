import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl, withPlatform } from './db.js';
import { registerPlatformRoutes } from './platform/routes.js';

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
const PASSWORD = 'kata-sandi-platform-123';
const ACCESS = 'akses-uji';
const access = async (token: string) => token === ACCESS;

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const platformUsername = `platform_${id}`;
const tenantCode = `A${id}`;
const tenantUsername = `admin_${id}`;

const app = buildApp({ db, redis });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  platform: { access },
  limits: { login: 1000, loginIp: 1000, refresh: 1000 },
});
registerPlatformRoutes(app, { pool: db, secret: SECRET, access });

let platformUserId: string;
const tempPlatformUserIds: string[] = [];
let tenantSchoolId: string;
let tenantToken: string;
const schoolIds: string[] = [];

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const accessHeader = { 'cf-access-jwt-assertion': ACCESS };

const platformLogin = () =>
  app.inject({
    method: 'POST',
    url: '/v1/auth/platform/login',
    headers: accessHeader,
    payload: { username: platformUsername, password: PASSWORD },
  });

let cachedPlatformToken: string | null = null;
async function platformToken(): Promise<string> {
  if (cachedPlatformToken) return cachedPlatformToken;
  const res = await platformLogin();
  cachedPlatformToken = res.json().data.accessToken as string;
  return cachedPlatformToken;
}

async function createSchool(input: { code: string; name: string }) {
  return app.inject({
    method: 'POST',
    url: '/v1/platform/schools',
    headers: { ...bearer(await platformToken()), ...accessHeader },
    payload: { ...input, level: 'MTs' },
  });
}

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);

  platformUserId = (
    await owner.query(
      'insert into users (school_id, username, password_hash, full_name, must_change_password) values (null, $1, $2, $3, false) returning id',
      [platformUsername, hash, 'Admin Platform'],
    )
  ).rows[0].id;

  tenantSchoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Platform Uji', 'MTs') returning id",
      [tenantCode],
    )
  ).rows[0].id;
  await owner.query(
    'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false)',
    [tenantSchoolId, tenantUsername, hash, 'Admin Tenant'],
  );

  const login = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { school: tenantCode, username: tenantUsername, password: PASSWORD },
  });
  tenantToken = login.json().data.accessToken;
});

afterAll(async () => {
  await owner.query('delete from sessions where user_id = $1', [platformUserId]);
  await owner.query('delete from audit_logs where actor_user_id = $1', [platformUserId]);
  await owner.query('delete from users where id = $1', [platformUserId]);

  if (tempPlatformUserIds.length > 0) {
    const ids = tempPlatformUserIds;
    await owner.query('delete from sessions where user_id = any($1::uuid[])', [ids]);
    await owner.query('delete from audit_logs where actor_user_id = any($1::uuid[])', [ids]);
    await owner.query('delete from users where id = any($1::uuid[])', [ids]);
  }

  await owner.query('delete from sessions where school_id = $1', [tenantSchoolId]);
  await owner.query('delete from audit_logs where school_id = $1', [tenantSchoolId]);
  await owner.query('delete from users where school_id = $1', [tenantSchoolId]);
  await owner.query('delete from schools where id = $1', [tenantSchoolId]);

  if (schoolIds.length > 0) {
    const ids = [schoolIds];
    await owner.query('delete from credential_issuances where school_id = any($1::uuid[])', ids);
    await owner.query('delete from credential_sequences where school_id = any($1::uuid[])', ids);
    await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
    await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
    await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
    await owner.query('delete from users where school_id = any($1::uuid[])', ids);
    await owner.query('delete from schools where id = any($1::uuid[])', ids);
  }

  await redis.del(
    `login:127.0.0.1:${tenantCode}:${tenantUsername}`,
    `platform-login:127.0.0.1:${platformUsername}`,
    `login-ip:127.0.0.1`,
  );
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('ganti password platform', () => {
  it('mengunci API platform sampai password sementara diganti', async () => {
    const username = `platform_temp_${id}`;
    const created = await owner.query(
      `insert into users (school_id, username, password_hash, full_name, must_change_password)
       values (null, $1, $2, 'Admin Sementara', true) returning id`,
      [username, await hashPassword(PASSWORD)],
    );
    tempPlatformUserIds.push(created.rows[0].id as string);

    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/platform/login',
      headers: accessHeader,
      payload: { username, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    const token = login.json().data.accessToken as string;

    const blocked = await app.inject({
      method: 'GET',
      url: '/v1/platform/schools',
      headers: { ...bearer(token), ...accessHeader },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const me = await app.inject({
      method: 'GET',
      url: '/v1/auth/platform/me',
      headers: { ...bearer(token), ...accessHeader },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data).toMatchObject({ username, mustChangePassword: true });

    const changed = await app.inject({
      method: 'POST',
      url: '/v1/auth/platform/change-password',
      headers: { ...bearer(token), ...accessHeader },
      payload: { currentPassword: PASSWORD, newPassword: 'sandi-platform-baru-1' },
    });
    expect(changed.statusCode).toBe(200);

    const allowed = await app.inject({
      method: 'GET',
      url: '/v1/platform/schools',
      headers: { ...bearer(token), ...accessHeader },
    });
    expect(allowed.statusCode).toBe(200);
  });
});

describe('login platform', () => {
  it('menerbitkan sesi tanpa school_id dan menolak token platform di rute tenant', async () => {
    const res = await platformLogin();

    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.refreshToken.startsWith('platform.')).toBe(true);
    expect(data.user).toMatchObject({ username: platformUsername });

    const session = await owner.query(
      'select school_id from sessions where user_id = $1 and revoked_at is null',
      [platformUserId],
    );
    expect(session.rows[0].school_id).toBeNull();

    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: bearer(data.accessToken),
    });
    expect(me.statusCode).toBe(401);
  });

  it('menolak request platform tanpa JWT Cloudflare Access', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/platform/login',
      payload: { username: platformUsername, password: PASSWORD },
    });
    expect(login.statusCode).toBe(403);
    expect(login.json().error.code).toBe('ACCESS_DENIED');

    const schools = await app.inject({
      method: 'POST',
      url: '/v1/platform/schools',
      headers: bearer(await platformToken()),
      payload: { code: `Y${id}`, name: 'Sekolah', level: 'MTs' },
    });
    expect(schools.statusCode).toBe(403);

    const refresh = await app.inject({
      method: 'POST',
      url: '/v1/auth/platform/refresh',
      payload: { refreshToken: 'platform.bukan-token' },
    });
    expect(refresh.statusCode).toBe(403);
  });

  it('memutar refresh token platform dan logout mencabut sesi', async () => {
    const start = (await platformLogin()).json().data;

    // Rute refresh tenant tidak boleh menerima token platform.
    const tenantRoute = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      headers: accessHeader,
      payload: { refreshToken: start.refreshToken },
    });
    expect(tenantRoute.statusCode).toBe(401);

    const rotated = await app.inject({
      method: 'POST',
      url: '/v1/auth/platform/refresh',
      headers: accessHeader,
      payload: { refreshToken: start.refreshToken },
    });
    expect(rotated.statusCode).toBe(200);
    const next = rotated.json().data;
    expect(next.refreshToken.startsWith('platform.')).toBe(true);

    const logout = await app.inject({
      method: 'POST',
      url: '/v1/auth/platform/logout',
      headers: { ...bearer(next.accessToken), ...accessHeader },
    });
    expect(logout.statusCode).toBe(200);

    const after = await app.inject({
      method: 'POST',
      url: '/v1/platform/schools',
      headers: { ...bearer(next.accessToken), ...accessHeader },
      payload: { code: `Z${id}`, name: 'Sekolah', level: 'MTs' },
    });
    expect(after.statusCode).toBe(401);
  });
});

describe('platform schools', () => {
  it('membuat sekolah, menormalkan zona waktu, dan menulis audit', async () => {
    const code = `P${id}`;
    const res = await createSchool({ code, name: 'Sekolah Baru' });

    expect(res.statusCode).toBe(201);
    const school = res.json().data;
    schoolIds.push(school.id);
    expect(school).toMatchObject({ code, name: 'Sekolah Baru', status: 'active' });
    expect(school.timezone).toBe('Asia/Jakarta');

    const row = await owner.query('select code, timezone from schools where id = $1', [school.id]);
    expect(row.rows[0]).toEqual({ code, timezone: 'Asia/Jakarta' });

    const audit = await owner.query(
      "select action, entity_type from audit_logs where action = 'school.created' and entity_id = $1",
      [school.id],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('menolak kode sekolah duplikat dengan 409', async () => {
    const code = `Q${id}`;
    const first = await createSchool({ code, name: 'Sekolah Pertama' });
    schoolIds.push(first.json().data.id);

    const second = await createSchool({ code, name: 'Sekolah Kedua' });

    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('SCHOOL_CODE_TAKEN');
  });

  it('mendaftar sekolah dengan filter status dan pencarian', async () => {
    const all = await app.inject({
      method: 'GET',
      url: '/v1/platform/schools?limit=100',
      headers: { ...bearer(await platformToken()), ...accessHeader },
    });
    expect(all.statusCode).toBe(200);
    // Konteks platform memang melihat semua sekolah (policy schools_platform).
    expect(all.json().data.some((row: { id: string }) => row.id === tenantSchoolId)).toBe(true);

    const byQuery = await app.inject({
      method: 'GET',
      url: `/v1/platform/schools?q=${tenantCode}`,
      headers: { ...bearer(await platformToken()), ...accessHeader },
    });
    const codes = (byQuery.json().data as { code: string }[]).map((row) => row.code);
    expect(codes).toContain(tenantCode);

    const suspended = await app.inject({
      method: 'GET',
      url: '/v1/platform/schools?status=suspended',
      headers: { ...bearer(await platformToken()), ...accessHeader },
    });
    expect(suspended.statusCode).toBe(200);
    expect(
      (suspended.json().data as { status: string }[]).every((row) => row.status === 'suspended'),
    ).toBe(true);

    const tenantAttempt = await app.inject({
      method: 'GET',
      url: '/v1/platform/schools',
      headers: { ...bearer(tenantToken), ...accessHeader },
    });
    expect(tenantAttempt.statusCode).toBe(401);
  });

  it('menolak kode dan zona waktu yang tidak valid', async () => {
    const badCode = await createSchool({ code: 'x', name: 'Sekolah' });
    expect(badCode.statusCode).toBe(400);

    const badZone = await app.inject({
      method: 'POST',
      url: '/v1/platform/schools',
      headers: { ...bearer(await platformToken()), ...accessHeader },
      payload: {
        code: `U${id}`,
        name: 'Sekolah',
        level: 'MTs',
        timezone: 'Bukan/Zona',
      },
    });
    expect(badZone.statusCode).toBe(400);
    expect(badZone.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('menolak token tenant di endpoint platform', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/platform/schools',
      headers: { ...bearer(tenantToken), ...accessHeader },
      payload: { code: `T${id}`, name: 'Sekolah', level: 'MTs' },
    });

    expect(res.statusCode).toBe(401);
  });

  it('menangguhkan sekolah, mencabut sesinya, dan menolak login', async () => {
    const code = `R${id}`;
    const created = await createSchool({ code, name: 'Sekolah Suspend' });
    const schoolId = created.json().data.id;
    schoolIds.push(schoolId);

    const hash = await hashPassword(PASSWORD);
    const userId = (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [schoolId, `siswa_${id}`, hash, 'Siswa'],
      )
    ).rows[0].id;
    await owner.query(
      "insert into sessions (school_id, user_id, refresh_token_hash, expires_at) values ($1, $2, $3, now() + interval '1 hour')",
      [schoolId, userId, randomUUID()],
    );

    const res = await app.inject({
      method: 'PATCH',
      url: `/v1/platform/schools/${schoolId}/status`,
      headers: { ...bearer(await platformToken()), ...accessHeader },
      payload: { status: 'suspended' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ id: schoolId, status: 'suspended' });

    const session = await owner.query('select revoked_at from sessions where school_id = $1', [
      schoolId,
    ]);
    expect(session.rows[0].revoked_at).not.toBeNull();

    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school: code, username: `siswa_${id}`, password: PASSWORD },
    });
    expect(login.statusCode).toBe(401);
  });

  it('mengembalikan 404 untuk sekolah yang tidak ada dan 400 untuk status asing', async () => {
    const missing = await app.inject({
      method: 'PATCH',
      url: `/v1/platform/schools/${randomUUID()}/status`,
      headers: { ...bearer(await platformToken()), ...accessHeader },
      payload: { status: 'suspended' },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('SCHOOL_NOT_FOUND');

    const invalid = await app.inject({
      method: 'PATCH',
      url: `/v1/platform/schools/${tenantSchoolId}/status`,
      headers: { ...bearer(await platformToken()), ...accessHeader },
      payload: { status: 'dihapus' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('tidak bisa membaca user atau sesi milik tenant', async () => {
    const users = await withPlatform(db, (client) =>
      client.query('select username from users where username = $1', [tenantUsername]),
    );
    const sessions = await withPlatform(db, (client) =>
      client.query('select id from sessions where school_id = $1', [tenantSchoolId]),
    );

    expect(users.rowCount).toBe(0);
    expect(sessions.rowCount).toBe(0);
  });
});

describe('onboarding admin sekolah', () => {
  it('membuat sekolah + admin pertama dengan username berurutan dan 5 urutan kredensial', async () => {
    const schoolCode = `O${id}`;
    const res = await app.inject({
      method: 'POST',
      url: '/v1/platform/schools',
      headers: { ...bearer(await platformToken()), ...accessHeader },
      payload: {
        code: schoolCode,
        name: 'Sekolah Onboarding',
        level: 'MTs',
        admin: { fullName: 'Admin Pertama', email: 'admin@sekolah.test' },
      },
    });

    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    const schoolId = data.id as string;
    schoolIds.push(schoolId);

    expect(data.admin).toMatchObject({
      username: `${schoolCode.toLowerCase()}-ADM-00001`,
      mustChangePassword: true,
    });
    expect(data.admin.temporaryPassword).toHaveLength(12);

    const sequences = await owner.query(
      'select role_key, last_value from credential_sequences where school_id = $1 order by role_key',
      [schoolId],
    );
    expect(sequences.rows).toEqual([
      { role_key: 'ADM', last_value: '1' },
      { role_key: 'GRU', last_value: '0' },
      { role_key: 'KEP', last_value: '0' },
      { role_key: 'SIS', last_value: '0' },
      { role_key: 'WAL', last_value: '0' },
    ]);

    // Password plaintext hanya di respons; DB menyimpan hash.
    const stored = await owner.query('select password_hash from users where id = $1', [
      data.admin.id,
    ]);
    expect(stored.rows[0].password_hash.startsWith('$argon2id$')).toBe(true);
    expect(stored.rows[0].password_hash).not.toContain(data.admin.temporaryPassword);

    // Admin baru bisa langsung login ke sekolahnya.
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: {
        school: schoolCode,
        username: data.admin.username,
        password: data.admin.temporaryPassword,
      },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().data.user.mustChangePassword).toBe(true);
  });

  it('menambah admin berikutnya ke sekolah yang sudah ada', async () => {
    const created = await createSchool({ code: `N${id}`, name: 'Sekolah Admin Kedua' });
    const schoolId = created.json().data.id as string;
    schoolIds.push(schoolId);

    const first = await app.inject({
      method: 'POST',
      url: `/v1/platform/schools/${schoolId}/admin`,
      headers: { ...bearer(await platformToken()), ...accessHeader },
      payload: { fullName: 'Admin Satu' },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json().data.username).toBe(`n${id.toLowerCase()}-ADM-00001`);

    const second = await app.inject({
      method: 'POST',
      url: `/v1/platform/schools/${schoolId}/admin`,
      headers: { ...bearer(await platformToken()), ...accessHeader },
      payload: { fullName: 'Admin Dua' },
    });
    expect(second.statusCode).toBe(201);
    expect(second.json().data.username).toBe(`n${id.toLowerCase()}-ADM-00002`);

    const unknown = await app.inject({
      method: 'POST',
      url: `/v1/platform/schools/${randomUUID()}/admin`,
      headers: { ...bearer(await platformToken()), ...accessHeader },
      payload: { fullName: 'Admin Hantu' },
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('SCHOOL_NOT_FOUND');
  });
});

describe('metrik platform', () => {
  it('menyajikan metrik proses dan basis data hanya untuk admin platform', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/platform/metrics',
      headers: { ...bearer(await platformToken()), ...accessHeader },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const data = res.json().data;
    expect(data.process.requests.total).toBeGreaterThan(0);
    expect(data.database).toMatchObject({
      outboxPending: expect.any(Number),
      activeSessions: expect.any(Number),
      schools: expect.any(Number),
    });

    const tenant = await app.inject({
      method: 'GET',
      url: '/v1/platform/metrics',
      headers: { ...bearer(tenantToken), ...accessHeader },
    });
    expect(tenant.statusCode).toBe(401);

    const noAccess = await app.inject({
      method: 'GET',
      url: '/v1/platform/metrics',
      headers: bearer(await platformToken()),
    });
    expect(noAccess.statusCode).toBe(403);
  });
});
