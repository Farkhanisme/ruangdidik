import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { resolveSchoolId, withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { isLocked, nextLockState } from './lock.js';
import { verifyPassword } from './password.js';
import { withinLimit, type Counter } from './rate-limit.js';
import { ACCESS_TTL_SECONDS, REFRESH_DAYS, createRefreshToken, signAccessToken } from './tokens.js';

export const LOGIN_LIMIT = 5;
const LOGIN_WINDOW_SECONDS = 60;

const loginBody = z.object({
  school: z.string().regex(/^[A-Za-z0-9]{3,8}$/),
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});

export interface AuthDeps {
  pool: Pool;
  redis: Counter;
  secret: string;
  /** Hanya untuk tes; default 5 percobaan per menit. */
  loginLimit?: number;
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

interface LoginInput {
  schoolId: string;
  username: string;
  password: string;
  ip: string;
  userAgent: string | null;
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

  const sessionId = randomUUID();
  const refresh = createRefreshToken(input.schoolId);
  await client.query(
    `insert into sessions (id, school_id, user_id, refresh_token_hash, ip, user_agent, expires_at)
     values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7))`,
    [sessionId, input.schoolId, user.id, refresh.hash, input.ip, input.userAgent, REFRESH_DAYS],
  );
  await client.query(
    'update users set failed_attempts = 0, locked_until = null, last_login_at = now() where id = $1',
    [user.id],
  );
  await writeAudit(client, {
    schoolId: input.schoolId,
    actorUserId: user.id,
    action: 'auth.login',
    entityType: 'session',
    entityId: sessionId,
    ip: input.ip,
    userAgent: input.userAgent,
  });

  return {
    accessToken: await signAccessToken(secret, {
      userId: user.id,
      sessionId,
      schoolId: input.schoolId,
    }),
    refreshToken: refresh.token,
    expiresIn: ACCESS_TTL_SECONDS,
    user: {
      id: user.id,
      username: input.username,
      fullName: user.full_name,
      mustChangePassword: user.must_change_password,
    },
  };
}

export function registerAuthRoutes(app: FastifyInstance, deps: AuthDeps): void {
  app.post('/v1/auth/login', async (request, reply) => {
    const parsed = loginBody.safeParse(request.body);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Data login tidak valid', 400);

    const { school, username, password } = parsed.data;
    const ip = clientIp(request);
    const allowed = await withinLimit(
      deps.redis,
      `login:${ip}:${school}:${username}`,
      deps.loginLimit ?? LOGIN_LIMIT,
      LOGIN_WINDOW_SECONDS,
    );
    if (!allowed) {
      throw new DomainError('TOO_MANY_REQUESTS', 'Terlalu banyak percobaan masuk', 429);
    }

    const schoolId = await resolveSchoolId(deps.pool, school);
    if (!schoolId) throw invalidCredentials();

    const agent = request.headers['user-agent'];
    const result = await withTenant(deps.pool, schoolId, (client) =>
      authenticate(client, deps.secret, {
        schoolId,
        username,
        password,
        ip,
        userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
      }),
    );
    if (!result) throw invalidCredentials();

    return reply.send({ data: result });
  });
}
