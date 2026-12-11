import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requirePlatformAuth } from '../auth/guard.js';
import { hashPassword } from '../auth/password.js';
import { formatUsername, generatePassword, usernamePrefix } from '../identity/credentials.js';
import { initSequences, nextSequence } from '../identity/sequence.js';
import { withPlatform } from '../db.js';
import { DomainError } from '../errors.js';
import { metrics } from '../metrics.js';
import { requirePlatformAccess, type AccessVerifier } from './access.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const adminBody = z.object({
  fullName: z.string().min(1).max(200),
  email: z.string().email().max(200).optional(),
  phone: z.string().max(50).optional(),
});

const schoolBody = z.object({
  code: z.string().regex(/^[A-Za-z0-9]{3,8}$/),
  name: z.string().min(1).max(200),
  level: z.string().min(1).max(50),
  address: z.string().max(500).optional(),
  phone: z.string().max(50).optional(),
  email: z.string().email().max(200).optional(),
  timezone: z
    .string()
    .min(1)
    .max(64)
    .default('Asia/Jakarta')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Zona waktu tidak dikenal'),
  admin: adminBody.optional(),
});

const statusBody = z.object({ status: z.enum(['active', 'suspended', 'archived']) });

const listQuery = z.object({
  status: z.enum(['active', 'suspended', 'archived']).optional(),
  q: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const params = z.object({ id: z.string().regex(UUID) });

export interface PlatformDeps {
  pool: Pool;
  secret: string;
  access: AccessVerifier;
}

interface SchoolRow {
  id: string;
  code: string;
  name: string;
  level: string;
  status: string;
  timezone: string;
}

function meta(request: FastifyRequest) {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

interface AdminInput {
  fullName: string;
  email?: string | undefined;
  phone?: string | undefined;
}

/** Admin sekolah pertama/berikutnya: username berurutan + password sementara sekali tampil. */
async function createSchoolAdmin(
  client: PoolClient,
  input: {
    schoolId: string;
    code: string;
    prefix: string | null;
    admin: AdminInput;
    passwordHash: string;
    actorId: string;
    meta: { ip: string; userAgent: string | null };
    temporaryPassword: string;
  },
) {
  const sequence = await nextSequence(client, input.schoolId, 'school_admin');
  const username = formatUsername(
    usernamePrefix(input.code, input.prefix),
    'school_admin',
    sequence,
  );

  const { rows } = await client.query<{ id: string }>(
    `insert into users (school_id, username, password_hash, full_name, phone, email)
     values ($1, $2, $3, $4, $5, $6)
     returning id`,
    [
      input.schoolId,
      username,
      input.passwordHash,
      input.admin.fullName,
      input.admin.phone ?? null,
      input.admin.email ?? null,
    ],
  );
  const userId = rows[0]!.id;

  await client.query(
    "insert into user_roles (school_id, user_id, role, granted_by) values ($1, $2, 'school_admin', $3)",
    [input.schoolId, userId, input.actorId],
  );
  await client.query(
    `insert into credential_issuances (school_id, user_id, role, username, issued_by, delivered_via)
     values ($1, $2, 'school_admin', $3, $4, 'ui_once')`,
    [input.schoolId, userId, username, input.actorId],
  );
  await writeAudit(client, {
    schoolId: input.schoolId,
    actorUserId: input.actorId,
    action: 'user.created',
    entityType: 'user',
    entityId: userId,
    after: { username, role: 'school_admin' },
    ...input.meta,
  });

  return {
    id: userId,
    username,
    fullName: input.admin.fullName,
    temporaryPassword: input.temporaryPassword,
    mustChangePassword: true,
  };
}

export function registerPlatformRoutes(app: FastifyInstance, deps: PlatformDeps): void {
  const guard = requirePlatformAuth({ pool: deps.pool, secret: deps.secret });
  const preHandler = [requirePlatformAccess(deps.access), guard];

  app.get('/v1/platform/metrics', { preHandler }, async (_request, reply) => {
    const { rows } = await deps.pool.query<{ data: Record<string, number> }>(
      'select platform_metrics() as data',
    );
    reply.header('cache-control', 'no-store');
    return reply.send({ data: { process: metrics.snapshot(), database: rows[0]?.data ?? {} } });
  });

  app.get('/v1/platform/schools', { preHandler }, async (request, reply) => {
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter daftar sekolah tidak valid', 400);
    }
    const { status, q, limit, offset } = parsed.data;

    const schools = await withPlatform(deps.pool, async (client) => {
      const { rows } = await client.query<SchoolRow>(
        `select id, code, name, level, status, timezone, created_at
           from schools
          where ($1::text is null or status::text = $1)
            and ($2::text is null or code ilike '%' || $2 || '%' or name ilike '%' || $2 || '%')
          order by created_at desc
          limit $3 offset $4`,
        [status ?? null, q ?? null, limit, offset],
      );
      return rows;
    });

    return reply.send({ data: schools, meta: { limit, offset, count: schools.length } });
  });

  app.post('/v1/platform/schools', { preHandler }, async (request, reply) => {
    const parsed = schoolBody.safeParse(request.body);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Data sekolah tidak valid', 400);

    const admin = parsed.data.admin;
    const temporaryPassword = admin ? generatePassword() : null;
    const passwordHash = temporaryPassword ? await hashPassword(temporaryPassword) : null;

    let result: { school: SchoolRow; admin: Awaited<ReturnType<typeof createSchoolAdmin>> | null };
    try {
      result = await withPlatform(deps.pool, async (client) => {
        const { rows } = await client.query<SchoolRow>(
          `insert into schools (code, name, level, address, phone, email, timezone)
           values ($1, $2, $3, $4, $5, $6, $7)
           returning id, code, name, level, status, timezone`,
          [
            parsed.data.code,
            parsed.data.name,
            parsed.data.level,
            parsed.data.address ?? null,
            parsed.data.phone ?? null,
            parsed.data.email ?? null,
            parsed.data.timezone,
          ],
        );
        const created = rows[0]!;
        // Baris tenant baru (sequences, admin) butuh konteks sekolah di transaksi ini.
        await client.query("select set_config('app.school_id', $1, true)", [created.id]);
        await initSequences(client, created.id);
        await writeAudit(client, {
          schoolId: null,
          actorUserId: request.platform.userId,
          action: 'school.created',
          entityType: 'school',
          entityId: created.id,
          after: { code: created.code, name: created.name, level: created.level },
          ...meta(request),
        });

        const firstAdmin =
          admin && passwordHash && temporaryPassword
            ? await createSchoolAdmin(client, {
                schoolId: created.id,
                code: created.code,
                prefix: null,
                admin,
                passwordHash,
                actorId: request.platform.userId,
                meta: meta(request),
                temporaryPassword,
              })
            : null;

        return { school: created, admin: firstAdmin };
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new DomainError('SCHOOL_CODE_TAKEN', 'Kode sekolah sudah dipakai', 409);
      }
      throw error;
    }

    return reply.status(201).send({ data: { ...result.school, admin: result.admin } });
  });

  app.post('/v1/platform/schools/:id/admin', { preHandler }, async (request, reply) => {
    const id = params.safeParse(request.params);
    const body = adminBody.safeParse(request.body);
    if (!id.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data admin tidak valid', 400);
    }

    const temporaryPassword = generatePassword();
    const passwordHash = await hashPassword(temporaryPassword);

    const created = await withPlatform(
      deps.pool,
      async (client) => {
        const { rows } = await client.query<{ code: string; username_prefix: string | null }>(
          'select code, username_prefix from schools where id = $1',
          [id.data.id],
        );
        const school = rows[0];
        if (!school) return null;

        return createSchoolAdmin(client, {
          schoolId: id.data.id,
          code: school.code,
          prefix: school.username_prefix,
          admin: body.data,
          passwordHash,
          actorId: request.platform.userId,
          meta: meta(request),
          temporaryPassword,
        });
      },
      id.data.id,
    );

    if (!created) throw new DomainError('SCHOOL_NOT_FOUND', 'Sekolah tidak ditemukan', 404);

    return reply.status(201).send({ data: created });
  });

  app.patch('/v1/platform/schools/:id/status', { preHandler }, async (request, reply) => {
    const id = params.safeParse(request.params);
    const body = statusBody.safeParse(request.body);
    if (!id.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data status tidak valid', 400);
    }

    const schoolId = id.data.id;
    const status = body.data.status;

    const school = await withPlatform(
      deps.pool,
      async (client) => {
        const current = await client.query<{ status: string }>(
          'select status from schools where id = $1 for update',
          [schoolId],
        );
        const before = current.rows[0];
        if (!before) return null;

        const { rows } = await client.query<SchoolRow>(
          `update schools set status = $1 where id = $2
           returning id, code, name, level, status, timezone`,
          [status, schoolId],
        );

        // Sekolah nonaktif: sesi lama tidak boleh bertahan. Guard juga menolak tiap
        // request, tetapi pencabutan membuat refresh token mati seketika.
        if (status !== 'active') {
          await client.query(
            'update sessions set revoked_at = now() where school_id = $1 and revoked_at is null',
            [schoolId],
          );
        }

        await writeAudit(client, {
          schoolId: null,
          actorUserId: request.platform.userId,
          action: 'school.status_changed',
          entityType: 'school',
          entityId: schoolId,
          before: { status: before.status },
          after: { status },
          ...meta(request),
        });
        return rows[0]!;
      },
      schoolId,
    );

    if (!school) throw new DomainError('SCHOOL_NOT_FOUND', 'Sekolah tidak ditemukan', 404);

    return reply.send({ data: school });
  });
}
