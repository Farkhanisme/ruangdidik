import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { resolveSchoolId, withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { isLocked, nextLockState } from './lock.js';
import { verifyPassword } from './password.js';
import { withinLimit, type Counter } from './rate-limit.js';
import {
  ACCESS_TTL_SECONDS,
  REFRESH_DAYS,
  createRefreshToken,
  parseRefreshToken,
  signAccessToken,
  verifyAccessToken,
  type AccessClaims,
} from './tokens.js';

export const LOGIN_LIMIT = 5;
const LOGIN_WINDOW_SECONDS = 60;

const loginBody = z.object({
  school: z.string().regex(/^[A-Za-z0-9]{3,8}$/),
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});

const refreshBody = z.object({ refreshToken: z.string().min(1).max(200) });

export interface AuthDeps {
  pool: Pool;
  redis: Counter;
  secret: string;
  /** Hanya untuk tes; default 5 percobaan per menit. */
  loginLimit?: number;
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

const invalidCredentials = (): DomainError =>
  new DomainError('INVALID_CREDENTIALS', 'Kode sekolah, username, atau password salah', 401);

const invalidRefresh = (): DomainError =>
  new DomainError('REFRESH_INVALID', 'Sesi tidak dapat diperpanjang, silakan masuk lagi', 401);

const unauthorized = (): DomainError =>
  new DomainError('UNAUTHORIZED', 'Token tidak valid, kedaluwarsa, atau sesi sudah berakhir', 401);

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
  input: { schoolId: string; userId: string; meta: RequestMeta },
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

/** null = kredensial salah, digabung dengan kasus lain agar tidak membocorkan akun mana yang ada. */
async function authenticate(client: PoolClient, secret: string, input: LoginInput) {
  const now = new Date();
  const { rows } = await client.query<UserRow>(
    `select id, password_hash, status, failed_attempts, locked_until, full_name, must_change_password
       from users where username = $1`,
    [input.username],
  );
  const user = rows[0];
  if (!user || user.status !== 'active' || isLocked(user.locked_until, now)) return null;

  // Argon2 dijalankan di dalam transaksi: menahan satu koneksi ~100 ms.
  // shortcut: pindahkan verifikasi ke luar transaksi bila login jadi bottleneck.
  if (!(await verifyPassword(input.password, user.password_hash))) {
    const next = nextLockState(user.failed_attempts, now);
    await client.query('update users set failed_attempts = $1, locked_until = $2 where id = $3', [
      next.failedAttempts,
      next.lockedUntil,
      user.id,
    ]);
    return null;
  }

  const session = await issueSession(client, secret, {
    schoolId: input.schoolId,
    userId: user.id,
    meta: input.meta,
  });
  await client.query(
    'update users set failed_attempts = 0, locked_until = null, last_login_at = now() where id = $1',
    [user.id],
  );
  await writeAudit(client, {
    schoolId: input.schoolId,
    actorUserId: user.id,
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
      id: user.id,
      username: input.username,
      fullName: user.full_name,
      mustChangePassword: user.must_change_password,
    },
  };
}

interface LoginInput {
  schoolId: string;
  username: string;
  password: string;
  meta: RequestMeta;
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
  schoolId: string;
  hash: string;
  meta: RequestMeta;
}

/** Sesi dicek ke DB, bukan hanya tanda tangan JWT: logout/rotasi harus langsung berlaku. */
async function currentSession(
  request: FastifyRequest,
  deps: AuthDeps,
): Promise<{ claims: AccessClaims; meta: RequestMeta }> {
  const header = request.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
  const claims = token ? await verifyAccessToken(deps.secret, token) : null;
  if (!claims) throw unauthorized();
  return { claims, meta: requestMeta(request) };
}

async function liveUser(client: PoolClient, claims: AccessClaims) {
  const { rows } = await client.query<{
    id: string;
    username: string;
    full_name: string;
    must_change_password: boolean;
  }>(
    `select u.id, u.username, u.full_name, u.must_change_password
       from sessions s
       join users u on u.id = s.user_id
      where s.id = $1 and u.id = $2
        and s.revoked_at is null and s.expires_at > now() and u.status = 'active'`,
    [claims.sessionId, claims.userId],
  );
  return rows[0] ?? null;
}

export function registerAuthRoutes(app: FastifyInstance, deps: AuthDeps): void {
  app.post('/v1/auth/login', async (request, reply) => {
    const parsed = loginBody.safeParse(request.body);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Data login tidak valid', 400);

    const { school, username, password } = parsed.data;
    const meta = requestMeta(request);
    const allowed = await withinLimit(
      deps.redis,
      `login:${meta.ip}:${school}:${username}`,
      deps.loginLimit ?? LOGIN_LIMIT,
      LOGIN_WINDOW_SECONDS,
    );
    if (!allowed) {
      throw new DomainError('TOO_MANY_REQUESTS', 'Terlalu banyak percobaan masuk', 429);
    }

    const schoolId = await resolveSchoolId(deps.pool, school);
    if (!schoolId) throw invalidCredentials();

    const result = await withTenant(deps.pool, schoolId, (client) =>
      authenticate(client, deps.secret, { schoolId, username, password, meta }),
    );
    if (!result) throw invalidCredentials();

    return reply.send({ data: result });
  });

  app.post('/v1/auth/refresh', async (request, reply) => {
    const parsed = refreshBody.safeParse(request.body);
    if (!parsed.success) throw invalidRefresh();

    const token = parseRefreshToken(parsed.data.refreshToken);
    if (!token) throw invalidRefresh();

    const result = await withTenant(deps.pool, token.schoolId, (client) =>
      rotateRefresh(client, deps.secret, {
        schoolId: token.schoolId,
        hash: token.hash,
        meta: requestMeta(request),
      }),
    );
    if (!result) throw invalidRefresh();

    return reply.send({ data: result });
  });

  app.post('/v1/auth/logout', async (request, reply) => {
    const { claims, meta } = await currentSession(request, deps);

    await withTenant(deps.pool, claims.schoolId, async (client) => {
      const { rowCount } = await client.query(
        'update sessions set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null',
        [claims.sessionId, claims.userId],
      );
      if (rowCount) {
        await writeAudit(client, {
          schoolId: claims.schoolId,
          actorUserId: claims.userId,
          action: 'auth.logout',
          entityType: 'session',
          entityId: claims.sessionId,
          ...meta,
        });
      }
    });

    return reply.send({ data: { ok: true } });
  });

  app.get('/v1/me', async (request, reply) => {
    const { claims } = await currentSession(request, deps);

    const user = await withTenant(deps.pool, claims.schoolId, (client) => liveUser(client, claims));
    if (!user) throw unauthorized();

    return reply.send({
      data: {
        id: user.id,
        username: user.username,
        fullName: user.full_name,
        mustChangePassword: user.must_change_password,
      },
    });
  });
}
