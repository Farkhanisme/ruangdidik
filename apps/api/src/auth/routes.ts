import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { resolveSchoolId, withPlatform, withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { requirePlatformAccess, type AccessVerifier } from '../platform/access.js';
import { loadGrants } from '../rbac/can.js';
import { requireAuth, requirePlatformAuth } from './guard.js';
import { isLocked, nextLockState } from './lock.js';
import { hashPassword, verifyPassword } from './password.js';
import { withinLimit, type Counter } from './rate-limit.js';
import {
  ACCESS_TTL_SECONDS,
  REFRESH_DAYS,
  createRefreshToken,
  parseRefreshToken,
  signAccessToken,
} from './tokens.js';

const WINDOW_SECONDS = 60;
const LOGIN_LIMIT = 5; // per IP + sekolah + username
// Per IP saja: menahan satu IP menyemprot banyak username. Sengaja longgar —
// satu sekolah bisa berbagi satu IP publik, dan 130 siswa login hampir bersamaan.
const LOGIN_IP_LIMIT = 300;
const REFRESH_LIMIT = 120;

const loginBody = z.object({
  school: z.string().regex(/^[A-Za-z0-9]{3,8}$/),
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});

const platformLoginBody = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});

const refreshBody = z.object({ refreshToken: z.string().min(1).max(200) });

const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12).max(200),
});

export interface AuthDeps {
  pool: Pool;
  redis: Counter;
  secret: string;
  /** Tanpa konfigurasi ini, rute platform tidak didaftarkan. */
  platform?: { access: AccessVerifier };
  /** Hanya untuk tes. */
  limits?: { login?: number; loginIp?: number; refresh?: number };
}

interface RequestMeta {
  ip: string;
  userAgent: string | null;
}

interface UserRow {
  id: string;
  password_hash: string;
  status: string;
  failed_attempts: number;
  locked_until: Date | null;
  full_name: string;
  must_change_password: boolean;
}

// Username yang tidak ada tetap melewati Argon2 dengan hash umpan, agar waktu
// respons tidak membocorkan akun mana yang terdaftar.
const DUMMY_HASH = await hashPassword(randomUUID());

const invalidCredentials = (): DomainError =>
  new DomainError('INVALID_CREDENTIALS', 'Kode sekolah, username, atau password salah', 401);

const invalidRefresh = (): DomainError =>
  new DomainError('REFRESH_INVALID', 'Sesi tidak dapat diperpanjang, silakan masuk lagi', 401);

const tooMany = (): DomainError =>
  new DomainError('TOO_MANY_REQUESTS', 'Terlalu banyak percobaan masuk', 429);

function requestMeta(request: FastifyRequest): RequestMeta {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

async function issueSession(
  client: PoolClient,
  secret: string,
  input: { schoolId: string | null; userId: string; meta: RequestMeta },
) {
  const sessionId = randomUUID();
  const refresh = createRefreshToken(input.schoolId);

  await client.query(
    `insert into sessions (id, school_id, user_id, refresh_token_hash, ip, user_agent, expires_at)
     values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7))`,
    [
      sessionId,
      input.schoolId,
      input.userId,
      refresh.hash,
      input.meta.ip,
      input.meta.userAgent,
      REFRESH_DAYS,
    ],
  );

  return {
    accessToken: await signAccessToken(secret, {
      userId: input.userId,
      sessionId,
      schoolId: input.schoolId,
    }),
    refreshToken: refresh.token,
    expiresIn: ACCESS_TTL_SECONDS,
    sessionId,
  };
}

async function findUser(client: PoolClient, username: string): Promise<UserRow | null> {
  const { rows } = await client.query<UserRow>(
    `select id, password_hash, status, failed_attempts, locked_until, full_name, must_change_password
       from users where username = $1`,
    [username],
  );
  return rows[0] ?? null;
}

/** Hanya dipanggil setelah password terbukti salah, dan hanya untuk akun aktif. */
async function recordFailure(
  client: PoolClient,
  input: { schoolId: string | null; user: UserRow; meta: RequestMeta },
): Promise<void> {
  const next = nextLockState(input.user.failed_attempts, new Date());
  await client.query('update users set failed_attempts = $1, locked_until = $2 where id = $3', [
    next.failedAttempts,
    next.lockedUntil,
    input.user.id,
  ]);

  // Kegagalan biasa hanya masuk log aplikasi (endpoint publik, tabel append-only).
  // Lockout jarang dan berdampak, jadi layak diaudit permanen.
  if (next.lockedUntil) {
    await writeAudit(client, {
      schoolId: input.schoolId,
      actorUserId: input.user.id,
      action: 'auth.lockout',
      entityType: 'user',
      entityId: input.user.id,
      after: { lockedUntil: next.lockedUntil.toISOString() },
      ...input.meta,
    });
  }
}

async function startSession(
  client: PoolClient,
  secret: string,
  input: { schoolId: string | null; username: string; user: UserRow; meta: RequestMeta },
) {
  const session = await issueSession(client, secret, {
    schoolId: input.schoolId,
    userId: input.user.id,
    meta: input.meta,
  });
  await client.query(
    'update users set failed_attempts = 0, locked_until = null, last_login_at = now() where id = $1',
    [input.user.id],
  );
  await writeAudit(client, {
    schoolId: input.schoolId,
    actorUserId: input.user.id,
    action: 'auth.login',
    entityType: 'session',
    entityId: session.sessionId,
    ...input.meta,
  });

  return {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresIn: session.expiresIn,
    user: {
      id: input.user.id,
      username: input.username,
      fullName: input.user.full_name,
      mustChangePassword: input.user.must_change_password,
    },
  };
}

interface SessionRow {
  session_id: string;
  user_id: string;
  revoked: boolean;
  fresh: boolean;
  active: boolean;
}

/**
 * Rotasi: token lama dicabut, token baru dibuat. Token lama yang dipakai lagi
 * berarti bocor — semua sesi user dicabut, bukan hanya yang itu.
 */
async function rotateRefresh(client: PoolClient, secret: string, input: RefreshInput) {
  const { rows } = await client.query<SessionRow>(
    `select s.id as session_id, s.user_id,
            (s.revoked_at is not null) as revoked,
            (s.expires_at > now()) as fresh,
            (u.status = 'active') as active
       from sessions s
       join users u on u.id = s.user_id
      where s.refresh_token_hash = $1
      for update of s`,
    [input.hash],
  );
  const row = rows[0];
  if (!row) return null;

  if (row.revoked) {
    await client.query(
      'update sessions set revoked_at = now() where user_id = $1 and revoked_at is null',
      [row.user_id],
    );
    await writeAudit(client, {
      schoolId: input.schoolId,
      actorUserId: row.user_id,
      action: 'auth.refresh_reused',
      entityType: 'session',
      entityId: row.session_id,
      ...input.meta,
    });
    return null;
  }

  if (!row.fresh || !row.active) return null;

  await client.query('update sessions set revoked_at = now() where id = $1', [row.session_id]);
  const session = await issueSession(client, secret, {
    schoolId: input.schoolId,
    userId: row.user_id,
    meta: input.meta,
  });

  return {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresIn: session.expiresIn,
  };
}

interface RefreshInput {
  schoolId: string | null;
  hash: string;
  meta: RequestMeta;
}

export function registerAuthRoutes(app: FastifyInstance, deps: AuthDeps): void {
  // Rute platform hanya ada bila Cloudflare Access dikonfigurasi (fail closed).
  const platformAccess = deps.platform ? requirePlatformAccess(deps.platform.access) : null;

  app.post('/v1/auth/login', async (request, reply) => {
    const parsed = loginBody.safeParse(request.body);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Data login tidak valid', 400);

    const { school, username, password } = parsed.data;
    const meta = requestMeta(request);
    const limit = deps.limits ?? {};

    const perAccount = await withinLimit(
      deps.redis,
      `login:${meta.ip}:${school}:${username}`,
      limit.login ?? LOGIN_LIMIT,
      WINDOW_SECONDS,
    );
    const perIp = await withinLimit(
      deps.redis,
      `login-ip:${meta.ip}`,
      limit.loginIp ?? LOGIN_IP_LIMIT,
      WINDOW_SECONDS,
    );
    if (!perAccount || !perIp) throw tooMany();

    const schoolId = await resolveSchoolId(deps.pool, school);
    if (!schoolId) {
      await verifyPassword(password, DUMMY_HASH);
      throw invalidCredentials();
    }

    const user = await withTenant(deps.pool, schoolId, (client) => findUser(client, username));
    if (!user) {
      await verifyPassword(password, DUMMY_HASH);
      throw invalidCredentials();
    }

    // Argon2 di luar transaksi: tidak ada koneksi DB yang tertahan ~100 ms.
    const valid = await verifyPassword(password, user.password_hash);
    const usable = user.status === 'active' && !isLocked(user.locked_until, new Date());

    if (!valid) {
      if (usable) {
        await withTenant(deps.pool, schoolId, (client) =>
          recordFailure(client, { schoolId, user, meta }),
        );
      }
      throw invalidCredentials();
    }
    if (!usable) throw invalidCredentials();

    const result = await withTenant(deps.pool, schoolId, (client) =>
      startSession(client, deps.secret, { schoolId, username, user, meta }),
    );

    return reply.send({ data: result });
  });

  if (platformAccess) {
    app.post('/v1/auth/platform/login', { preHandler: platformAccess }, async (request, reply) => {
      const parsed = platformLoginBody.safeParse(request.body);
      if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Data login tidak valid', 400);

      const { username, password } = parsed.data;
      const meta = requestMeta(request);
      const limit = deps.limits ?? {};

      const perAccount = await withinLimit(
        deps.redis,
        `platform-login:${meta.ip}:${username}`,
        limit.login ?? LOGIN_LIMIT,
        WINDOW_SECONDS,
      );
      const perIp = await withinLimit(
        deps.redis,
        `platform-login-ip:${meta.ip}`,
        limit.loginIp ?? LOGIN_IP_LIMIT,
        WINDOW_SECONDS,
      );
      if (!perAccount || !perIp) throw tooMany();

      // Policy users_platform hanya mengembalikan baris school_id NULL.
      const user = await withPlatform(deps.pool, (client) => findUser(client, username));
      if (!user) {
        await verifyPassword(password, DUMMY_HASH);
        throw invalidCredentials();
      }

      const valid = await verifyPassword(password, user.password_hash);
      const usable = user.status === 'active' && !isLocked(user.locked_until, new Date());

      if (!valid) {
        if (usable) {
          await withPlatform(deps.pool, (client) =>
            recordFailure(client, { schoolId: null, user, meta }),
          );
        }
        throw invalidCredentials();
      }
      if (!usable) throw invalidCredentials();

      const result = await withPlatform(deps.pool, (client) =>
        startSession(client, deps.secret, { schoolId: null, username, user, meta }),
      );

      return reply.send({ data: result });
    });

    app.post(
      '/v1/auth/platform/refresh',
      { preHandler: platformAccess },
      async (request, reply) => {
        const meta = requestMeta(request);
        const allowed = await withinLimit(
          deps.redis,
          `refresh:${meta.ip}`,
          deps.limits?.refresh ?? REFRESH_LIMIT,
          WINDOW_SECONDS,
        );
        if (!allowed) throw tooMany();

        const parsed = refreshBody.safeParse(request.body);
        if (!parsed.success) throw invalidRefresh();

        const token = parseRefreshToken(parsed.data.refreshToken);
        if (!token || token.schoolId !== null) throw invalidRefresh();

        const result = await withPlatform(deps.pool, (client) =>
          rotateRefresh(client, deps.secret, { schoolId: null, hash: token.hash, meta }),
        );
        if (!result) throw invalidRefresh();

        return reply.send({ data: result });
      },
    );
  }

  app.post('/v1/auth/refresh', async (request, reply) => {
    const meta = requestMeta(request);
    const allowed = await withinLimit(
      deps.redis,
      `refresh:${meta.ip}`,
      deps.limits?.refresh ?? REFRESH_LIMIT,
      WINDOW_SECONDS,
    );
    if (!allowed) throw tooMany();

    const parsed = refreshBody.safeParse(request.body);
    if (!parsed.success) throw invalidRefresh();

    const token = parseRefreshToken(parsed.data.refreshToken);
    // Sesi platform punya rute sendiri di balik Cloudflare Access.
    if (!token || token.schoolId === null) throw invalidRefresh();

    const result = await withTenant(deps.pool, token.schoolId, (client) =>
      rotateRefresh(client, deps.secret, { schoolId: token.schoolId, hash: token.hash, meta }),
    );
    if (!result) throw invalidRefresh();

    return reply.send({ data: result });
  });

  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  if (platformAccess) {
    const platformGuard = requirePlatformAuth({ pool: deps.pool, secret: deps.secret });
    app.post(
      '/v1/auth/platform/logout',
      { preHandler: [platformAccess, platformGuard] },
      async (request, reply) => {
        const { userId, sessionId } = request.platform;

        await withPlatform(deps.pool, async (client) => {
          const { rowCount } = await client.query(
            'update sessions set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null',
            [sessionId, userId],
          );
          if (rowCount) {
            await writeAudit(client, {
              schoolId: null,
              actorUserId: userId,
              action: 'auth.logout',
              entityType: 'session',
              entityId: sessionId,
              ...requestMeta(request),
            });
          }
        });

        return reply.send({ data: { ok: true } });
      },
    );

    app.get(
      '/v1/auth/platform/me',
      { preHandler: [platformAccess, platformGuard] },
      async (request, reply) => {
        const { userId, username, fullName, mustChangePassword } = request.platform;
        return reply.send({
          data: { id: userId, username, fullName, mustChangePassword },
        });
      },
    );

    app.post(
      '/v1/auth/platform/change-password',
      { preHandler: [platformAccess, platformGuard] },
      async (request, reply) => {
        const parsed = changePasswordBody.safeParse(request.body);
        if (!parsed.success) {
          throw new DomainError('VALIDATION_ERROR', 'Data password tidak valid', 400);
        }
        const { currentPassword, newPassword } = parsed.data;
        const { userId, sessionId, username } = request.platform;

        if (newPassword.toLowerCase() === username.toLowerCase()) {
          throw new DomainError(
            'PASSWORD_IS_USERNAME',
            'Password tidak boleh sama dengan username',
            400,
          );
        }

        const digest = await withPlatform(deps.pool, async (client) => {
          const { rows } = await client.query<{ password_hash: string }>(
            'select password_hash from users where id = $1 and school_id is null',
            [userId],
          );
          return rows[0]?.password_hash ?? null;
        });
        if (!digest || !(await verifyPassword(currentPassword, digest))) {
          throw new DomainError('INVALID_CREDENTIALS', 'Password saat ini salah', 401);
        }

        const passwordHash = await hashPassword(newPassword);

        await withPlatform(deps.pool, async (client) => {
          await client.query(
            'update users set password_hash = $1, must_change_password = false where id = $2 and school_id is null',
            [passwordHash, userId],
          );
          await client.query(
            'update sessions set revoked_at = now() where user_id = $1 and id <> $2 and revoked_at is null',
            [userId, sessionId],
          );
          await writeAudit(client, {
            schoolId: null,
            actorUserId: userId,
            action: 'user.password_changed',
            entityType: 'user',
            entityId: userId,
            ...requestMeta(request),
          });
        });

        return reply.send({ data: { ok: true, mustChangePassword: false } });
      },
    );
  }

  app.post('/v1/auth/logout', { preHandler: guard }, async (request, reply) => {
    const { schoolId, userId, sessionId } = request.auth;

    await withTenant(deps.pool, schoolId, async (client) => {
      const { rowCount } = await client.query(
        'update sessions set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null',
        [sessionId, userId],
      );
      if (rowCount) {
        await writeAudit(client, {
          schoolId,
          actorUserId: userId,
          action: 'auth.logout',
          entityType: 'session',
          entityId: sessionId,
          ...requestMeta(request),
        });
      }
    });

    return reply.send({ data: { ok: true } });
  });

  app.get('/v1/me', { preHandler: guard }, async (request, reply) => {
    const { auth } = request;

    // Untuk menu UI saja; otorisasi tetap di `can()`.
    const { roles, grants } = await withTenant(deps.pool, auth.schoolId, async (client) => {
      const roleRows = await client.query<{ role: string }>(
        'select role from user_roles where user_id = $1',
        [auth.userId],
      );
      return {
        roles: roleRows.rows.map((row) => row.role),
        grants: await loadGrants(client, auth.userId),
      };
    });

    const now = new Date();
    const assignedPermissions = grants.assignments
      .filter(
        (row) =>
          row.effect === 'grant' &&
          row.validFrom <= now &&
          (row.validTo === null || row.validTo > now),
      )
      .map((row) => row.permissionCode);
    return reply.send({
      data: {
        id: auth.userId,
        username: auth.username,
        fullName: auth.fullName,
        mustChangePassword: auth.mustChangePassword,
        schoolId: auth.schoolId,
        roles,
        permissions: [
          ...new Set([
            ...grants.rolePermissions,
            ...grants.subRolePermissions,
            ...assignedPermissions,
          ]),
        ],
      },
    });
  });
}
