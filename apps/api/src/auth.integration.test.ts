import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';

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
const code = `T${id}`;
const suspendedCode = `S${id}`;
const username = {
  ok: `ok_${id}`,
  wrong: `w_${id}`,
  lock: `lk_${id}`,
  rate: `rl_${id}`,
  flow: `fl_${id}`,
};

const apps = {
  normal: buildApp({ db, redis }),
  lock: buildApp({ db, redis }),
  rate: buildApp({ db, redis }),
  ip: buildApp({ db, redis }),
  refresh: buildApp({ db, redis }),
};
registerAuthRoutes(apps.normal, { pool: db, redis, secret: SECRET });
registerAuthRoutes(apps.lock, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerAuthRoutes(apps.rate, { pool: db, redis, secret: SECRET, limits: { login: 2 } });
registerAuthRoutes(apps.ip, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 2 },
});
registerAuthRoutes(apps.refresh, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { refresh: 2 },
});

const login = (app: (typeof apps)['normal'], user: string, password = PASSWORD, school = code) =>
  app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { school, username: user, password },
  });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const me = (app: (typeof apps)['normal'], token: string) =>
  app.inject({ method: 'GET', url: '/v1/me', headers: bearer(token) });

const refresh = (app: (typeof apps)['normal'], refreshToken: string) =>
  app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } });

let schoolId: string;
let suspendedId: string;

beforeAll(async () => {
  // Hitungan rate limit bertahan 60 detik; bersihkan IP tetap yang dipakai tes
  // agar run berulang tidak saling mewarisi batas.
  await redis.del('login-ip:203.0.113.9', 'refresh:203.0.113.10');

  const hash = await hashPassword(PASSWORD);

  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Auth', 'MTs') returning id",
      [code],
    )
  ).rows[0].id;
  suspendedId = (
    await owner.query(
      "insert into schools (code, name, level, status) values ($1, 'Tenant Suspend', 'MTs', 'suspended') returning id",
      [suspendedCode],
    )
  ).rows[0].id;

  for (const [key, user] of Object.entries(username)) {
    await owner.query(
      'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false)',
      [key === 'rate' ? suspendedId : schoolId, user, hash, `User ${key}`],
    );
  }
});

afterAll(async () => {
  const ids = [[schoolId, suspendedId]];
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);

  await redis.del(
    ...Object.values(username).map((user) => `login:127.0.0.1:${code}:${user}`),
    ...Object.values(username).map((user) => `login:127.0.0.1:${suspendedCode}:${user}`),
  );

  for (const app of Object.values(apps)) await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('POST /v1/auth/login', () => {
  it('menerbitkan token, menyimpan sesi, dan menulis audit', async () => {
    const res = await login(apps.normal, username.ok);

    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.accessToken.split('.')).toHaveLength(3);
    expect(data.refreshToken.startsWith(`${schoolId}.`)).toBe(true);
    expect(data.expiresIn).toBe(900);
    expect(data.user).toMatchObject({ username: username.ok, mustChangePassword: false });

    const sessions = await owner.query(
      'select refresh_token_hash, revoked_at from sessions where school_id = $1',
      [schoolId],
    );
    expect(sessions.rowCount).toBe(1);
    expect(sessions.rows[0].refresh_token_hash).toHaveLength(64);
    expect(sessions.rows[0].revoked_at).toBeNull();

    const audit = await owner.query(
      "select action, actor_user_id from audit_logs where school_id = $1 and action = 'auth.login'",
      [schoolId],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('menolak password salah dan menambah hitungan gagal', async () => {
    const res = await login(apps.normal, username.wrong, 'salah');

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_CREDENTIALS');

    const user = await owner.query('select failed_attempts from users where username = $1', [
      username.wrong,
    ]);
    expect(user.rows[0].failed_attempts).toBe(1);

    // Kegagalan biasa tidak menulis audit_logs (tabel append-only, endpoint publik).
    const audit = await owner.query(
      'select count(*)::int as n from audit_logs where actor_user_id in (select id from users where username = $1)',
      [username.wrong],
    );
    expect(audit.rows[0].n).toBe(0);
  });

  it('mengunci akun setelah 5 percobaan gagal', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await login(apps.lock, username.lock, 'salah')).statusCode).toBe(401);
    }

    // Password benar tetap ditolak selama kunci aktif.
    expect((await login(apps.lock, username.lock)).statusCode).toBe(401);

    const user = await owner.query('select locked_until from users where username = $1', [
      username.lock,
    ]);
    expect(user.rows[0].locked_until).not.toBeNull();

    // Lockout jarang dan berdampak, jadi harus terekam permanen.
    const audit = await owner.query(
      "select count(*)::int as n from audit_logs where action = 'auth.lockout' and actor_user_id in (select id from users where username = $1)",
      [username.lock],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('menolak sekolah yang tidak ada atau tidak aktif', async () => {
    expect((await login(apps.normal, username.ok, PASSWORD, 'TIDAKADA')).statusCode).toBe(401);
    expect((await login(apps.normal, username.rate, PASSWORD, suspendedCode)).statusCode).toBe(401);
  });

  it('membatasi percobaan per IP dan username', async () => {
    expect((await login(apps.rate, username.rate, 'salah')).statusCode).toBe(401);
    expect((await login(apps.rate, username.rate, 'salah')).statusCode).toBe(401);

    const third = await login(apps.rate, username.rate, 'salah');
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe('TOO_MANY_REQUESTS');
  });

  it('membatasi total percobaan per IP walau username berganti-ganti', async () => {
    const attempt = (user: string) =>
      apps.ip.inject({
        method: 'POST',
        url: '/v1/auth/login',
        remoteAddress: '203.0.113.9',
        payload: { school: code, username: user, password: 'salah' },
      });

    expect((await attempt(username.ok)).statusCode).toBe(401);
    expect((await attempt(username.wrong)).statusCode).toBe(401);
    expect((await attempt(username.lock)).statusCode).toBe(429);
  });

  it('menolak body yang tidak valid', async () => {
    const res = await apps.normal.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school: 'x', username: '', password: '' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });
});

describe('refresh, me, logout', () => {
  it('alur lengkap: login → me → refresh → logout', async () => {
    const start = (await login(apps.normal, username.flow)).json().data;

    const profil = await me(apps.normal, start.accessToken);
    expect(profil.statusCode).toBe(200);
    expect(profil.json().data).toMatchObject({
      username: username.flow,
      mustChangePassword: false,
    });

    const rotated = await refresh(apps.normal, start.refreshToken);
    expect(rotated.statusCode).toBe(200);
    const next = rotated.json().data;
    expect(next.refreshToken).not.toBe(start.refreshToken);

    // Sesi lama sudah dicabut, jadi access token lamanya ikut mati.
    expect((await me(apps.normal, start.accessToken)).statusCode).toBe(401);
    expect((await me(apps.normal, next.accessToken)).statusCode).toBe(200);

    const logout = await apps.normal.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: bearer(next.accessToken),
    });
    expect(logout.statusCode).toBe(200);

    expect((await me(apps.normal, next.accessToken)).statusCode).toBe(401);
    expect((await refresh(apps.normal, next.refreshToken)).statusCode).toBe(401);
  });

  it('mendeteksi reuse lalu mencabut semua sesi user', async () => {
    const first = (await login(apps.normal, username.flow)).json().data;
    const second = (await refresh(apps.normal, first.refreshToken)).json().data;
    expect((await me(apps.normal, second.accessToken)).statusCode).toBe(200);

    // Token yang sudah diputar dipakai lagi.
    expect((await refresh(apps.normal, first.refreshToken)).statusCode).toBe(401);

    // Sesi terbaru pun ikut dicabut.
    expect((await me(apps.normal, second.accessToken)).statusCode).toBe(401);

    const audit = await owner.query(
      "select count(*)::int as n from audit_logs where school_id = $1 and action = 'auth.refresh_reused'",
      [schoolId],
    );
    expect(audit.rows[0].n).toBeGreaterThan(0);
  });

  it('membatasi laju refresh per IP', async () => {
    const call = () =>
      apps.refresh.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        remoteAddress: '203.0.113.10',
        payload: { refreshToken: 'bukan-token' },
      });

    expect((await call()).statusCode).toBe(401);
    expect((await call()).statusCode).toBe(401);
    expect((await call()).statusCode).toBe(429);
  });

  it('menolak sesi yang sekolahnya ditangguhkan', async () => {
    const session = (await login(apps.normal, username.ok)).json().data;

    await owner.query("update schools set status = 'suspended' where id = $1", [schoolId]);
    try {
      const res = await me(apps.normal, session.accessToken);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('SCHOOL_SUSPENDED');
    } finally {
      await owner.query("update schools set status = 'active' where id = $1", [schoolId]);
    }

    // Guard membaca status sekolah per request, jadi pemulihan langsung berlaku.
    expect((await me(apps.normal, session.accessToken)).statusCode).toBe(200);
  });

  it('menolak token akses palsu dan refresh token rusak', async () => {
    expect((await me(apps.normal, 'bukan.jwt.sah')).statusCode).toBe(401);
    expect((await refresh(apps.normal, 'bukan-token')).statusCode).toBe(401);
  });
});
