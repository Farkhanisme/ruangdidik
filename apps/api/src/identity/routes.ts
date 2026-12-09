import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { requireAuth } from '../auth/guard.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { createCan, type Can } from '../rbac/can.js';
import {
  CREDENTIAL_ROLES,
  formatUsername,
  generatePassword,
  usernamePrefix,
  type CredentialRole,
} from './credentials.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const userBody = z.object({
  fullName: z.string().min(1).max(200),
  role: z.enum(CREDENTIAL_ROLES as [CredentialRole, ...CredentialRole[]]),
  email: z.string().email().max(200).optional(),
  phone: z.string().max(50).optional(),
  subRoles: z.array(z.string().min(1).max(50)).max(10).optional(),
});

const params = z.object({ id: z.string().regex(UUID) });

const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12).max(200),
});

export interface IdentityDeps {
  pool: Pool;
  secret: string;
  /** Tes menyuntikkan `can()` dengan TTL 0; produksi memakai default 60 detik. */
  can?: Can;
  /** Tes butuh pembacaan segar saat mengubah role langsung di DB. */
  cacheTtlSeconds?: number;
}

interface RequestMeta {
  ip: string;
  userAgent: string | null;
}

function requestMeta(request: FastifyRequest): RequestMeta {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

async function authorize(
  can: Can,
  actor: { schoolId: string; userId: string },
  permission: string,
) {
  if (!(await can(actor, permission))) {
    throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
  }
}

/** Nomor urut atomik per sekolah+peran; bolong boleh, duplikat tidak. */
async function nextSequence(client: PoolClient, schoolId: string, role: CredentialRole) {
  const { rows } = await client.query<{ last_value: string }>(
    `insert into credential_sequences (school_id, role_key, last_value)
     values ($1, $2, 1)
     on conflict (school_id, role_key) do update
       set last_value = credential_sequences.last_value + 1, updated_at = now()
     returning last_value`,
    [schoolId, role],
  );
  return Number(rows[0]!.last_value);
}

async function revokeSessions(client: PoolClient, userId: string, exceptSessionId?: string) {
  await client.query(
    `update sessions set revoked_at = now()
      where user_id = $1 and revoked_at is null and ($2::uuid is null or id <> $2)`,
    [userId, exceptSessionId ?? null],
  );
}

const listQuery = z.object({
  role: z.enum(CREDENTIAL_ROLES as [CredentialRole, ...CredentialRole[]]).optional(),
  status: z.enum(['active', 'inactive', 'locked']).optional(),
  q: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export function registerUserRoutes(app: FastifyInstance, deps: IdentityDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });
  const can =
    deps.can ??
    createCan({
      pool: deps.pool,
      ...(deps.cacheTtlSeconds === undefined ? {} : { ttlSeconds: deps.cacheTtlSeconds }),
    });

  app.get('/v1/users', { preHandler: guard }, async (request, reply) => {
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter daftar pengguna tidak valid', 400);
    }
    const { role, status, q, limit, offset } = parsed.data;
    const { schoolId, userId } = request.auth;

    await authorize(can, { schoolId, userId }, 'user.read');

    const rows = await withTenant(deps.pool, schoolId, async (client) => {
      const { rows } = await client.query(
        `select u.id, u.username, u.full_name, u.status, u.must_change_password,
                u.last_login_at, u.created_at, r.role
           from users u
           join user_roles r on r.user_id = u.id
          where ($1::text is null or r.role::text = $1)
            and ($2::text is null or u.status::text = $2)
            and ($3::text is null or u.username ilike '%' || $3 || '%' or u.full_name ilike '%' || $3 || '%')
          order by u.username
          limit $4 offset $5`,
        [role ?? null, status ?? null, q ?? null, limit, offset],
      );
      return rows;
    });

    return reply.send({ data: rows, meta: { limit, offset, count: rows.length } });
  });

  app.post('/v1/users', { preHandler: guard }, async (request, reply) => {
    const parsed = userBody.safeParse(request.body);
    if (!parsed.success)
      throw new DomainError('VALIDATION_ERROR', 'Data pengguna tidak valid', 400);
    const { fullName, role, email, phone, subRoles } = parsed.data;
    const { schoolId, userId } = request.auth;
    const meta = requestMeta(request);

    // Argon2 di luar transaksi supaya koneksi DB tidak tertahan.
    const temporaryPassword = generatePassword();
    const passwordHash = await hashPassword(temporaryPassword);

    await authorize(can, { schoolId, userId }, 'user.create');

    const created = await withTenant(deps.pool, schoolId, async (client) => {
      if (subRoles?.length) {
        const { rows } = await client.query<{ code: string }>(
          'select code from sub_role_catalog where code = any($1::text[]) and applies_to = $2',
          [subRoles, role],
        );
        const unknown = subRoles.filter((code) => !rows.some((row) => row.code === code));
        if (unknown.length) {
          throw new DomainError(
            'SUB_ROLE_UNKNOWN',
            `Sub-role tidak dikenal: ${unknown.join(', ')}`,
            400,
          );
        }
      }

      const { rows: schools } = await client.query<{
        code: string;
        username_prefix: string | null;
      }>('select code, username_prefix from schools where id = $1', [schoolId]);
      const school = schools[0];
      if (!school) throw new DomainError('SCHOOL_NOT_FOUND', 'Sekolah tidak ditemukan', 404);

      const sequence = await nextSequence(client, schoolId, role);
      const username = formatUsername(
        usernamePrefix(school.code, school.username_prefix),
        role,
        sequence,
      );

      const { rows: users } = await client.query<{ id: string }>(
        `insert into users (school_id, username, password_hash, full_name, phone, email)
         values ($1, $2, $3, $4, $5, $6)
         returning id`,
        [schoolId, username, passwordHash, fullName, phone ?? null, email ?? null],
      );
      const id = users[0]!.id;

      await client.query(
        'insert into user_roles (school_id, user_id, role, granted_by) values ($1, $2, $3, $4)',
        [schoolId, id, role, userId],
      );
      for (const code of subRoles ?? []) {
        await client.query(
          'insert into user_sub_roles (school_id, user_id, sub_role_code, created_by) values ($1, $2, $3, $4)',
          [schoolId, id, code, userId],
        );
      }
      await client.query(
        `insert into credential_issuances (school_id, user_id, role, username, issued_by, delivered_via)
         values ($1, $2, $3, $4, $5, 'ui_once')`,
        [schoolId, id, role, username, userId],
      );
      await writeAudit(client, {
        schoolId,
        actorUserId: userId,
        action: 'user.created',
        entityType: 'user',
        entityId: id,
        after: { username, role, subRoles: subRoles ?? [] },
        ...meta,
      });

      return { id, username, fullName, role, subRoles: subRoles ?? [] };
    });

    return reply.status(201).send({
      data: { ...created, temporaryPassword, mustChangePassword: true },
    });
  });

  app.post('/v1/users/:id/reset-password', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'ID pengguna tidak valid', 400);
    const { schoolId, userId } = request.auth;
    const meta = requestMeta(request);

    const temporaryPassword = generatePassword();
    const passwordHash = await hashPassword(temporaryPassword);

    await authorize(can, { schoolId, userId }, 'user.reset_password');

    const target = await withTenant(deps.pool, schoolId, async (client) => {
      const { rows } = await client.query<{ id: string; username: string }>(
        'select id, username from users where id = $1',
        [parsed.data.id],
      );
      const user = rows[0];
      if (!user) throw new DomainError('USER_NOT_FOUND', 'Pengguna tidak ditemukan', 404);
      if (user.id === userId) {
        throw new DomainError(
          'CANNOT_RESET_SELF',
          'Gunakan ganti password untuk akun sendiri',
          400,
        );
      }

      await client.query(
        `update users
            set password_hash = $1, must_change_password = true,
                failed_attempts = 0, locked_until = null
          where id = $2`,
        [passwordHash, user.id],
      );
      await revokeSessions(client, user.id);
      await client.query(
        `insert into credential_issuances (school_id, user_id, role, username, issued_by, delivered_via)
         select $1, u.id, r.role, u.username, $2, 'ui_once'
           from users u join user_roles r on r.user_id = u.id
          where u.id = $3`,
        [schoolId, userId, user.id],
      );
      await writeAudit(client, {
        schoolId,
        actorUserId: userId,
        action: 'user.password_reset',
        entityType: 'user',
        entityId: user.id,
        ...meta,
      });

      return { id: user.id, username: user.username };
    });

    return reply.send({ data: { ...target, temporaryPassword, mustChangePassword: true } });
  });

  app.post('/v1/auth/change-password', { preHandler: guard }, async (request, reply) => {
    const parsed = changePasswordBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data password tidak valid', 400);
    }
    const { currentPassword, newPassword } = parsed.data;
    const { schoolId, userId, sessionId, username } = request.auth;
    const meta = requestMeta(request);

    if (newPassword.toLowerCase() === username.toLowerCase()) {
      throw new DomainError(
        'PASSWORD_IS_USERNAME',
        'Password tidak boleh sama dengan username',
        400,
      );
    }

    const digest = await withTenant(deps.pool, schoolId, async (client) => {
      const { rows } = await client.query<{ password_hash: string }>(
        'select password_hash from users where id = $1',
        [userId],
      );
      return rows[0]?.password_hash ?? null;
    });
    if (!digest || !(await verifyPassword(currentPassword, digest))) {
      throw new DomainError('INVALID_CREDENTIALS', 'Password saat ini salah', 401);
    }

    const passwordHash = await hashPassword(newPassword);

    await withTenant(deps.pool, schoolId, async (client) => {
      await client.query(
        'update users set password_hash = $1, must_change_password = false where id = $2',
        [passwordHash, userId],
      );
      // Sesi lain dicabut; sesi yang sedang dipakai tetap hidup.
      await revokeSessions(client, userId, sessionId);
      await writeAudit(client, {
        schoolId,
        actorUserId: userId,
        action: 'user.password_changed',
        entityType: 'user',
        entityId: userId,
        ...meta,
      });
    });

    return reply.send({ data: { ok: true, mustChangePassword: false } });
  });
}
