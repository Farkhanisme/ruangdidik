import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requirePlatformAuth } from '../auth/guard.js';
import { withPlatform } from '../db.js';
import { DomainError } from '../errors.js';
import { requirePlatformAccess, type AccessVerifier } from './access.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
});

const statusBody = z.object({ status: z.enum(['active', 'suspended', 'archived']) });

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

export function registerPlatformRoutes(app: FastifyInstance, deps: PlatformDeps): void {
  const guard = requirePlatformAuth({ pool: deps.pool, secret: deps.secret });
  const preHandler = [requirePlatformAccess(deps.access), guard];

  app.post('/v1/platform/schools', { preHandler }, async (request, reply) => {
    const parsed = schoolBody.safeParse(request.body);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Data sekolah tidak valid', 400);

    let school: SchoolRow;
    try {
      school = await withPlatform(deps.pool, async (client) => {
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
        await writeAudit(client, {
          schoolId: null,
          actorUserId: request.platform.userId,
          action: 'school.created',
          entityType: 'school',
          entityId: created.id,
          after: { code: created.code, name: created.name, level: created.level },
          ...meta(request),
        });
        return created;
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new DomainError('SCHOOL_CODE_TAKEN', 'Kode sekolah sudah dipakai', 409);
      }
      throw error;
    }

    return reply.status(201).send({ data: school });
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
