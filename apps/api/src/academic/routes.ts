import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const idParams = z.object({ id: z.string().regex(UUID) });
const listQuery = z
  .object({
    academicYearId: z.string().regex(UUID).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .passthrough();

const yearBody = z
  .object({
    name: z.string().min(1).max(50),
    startsOn: z.string().regex(DATE),
    endsOn: z.string().regex(DATE),
  })
  .refine((value) => value.startsOn < value.endsOn, {
    message: 'startsOn harus sebelum endsOn',
  });

const yearPatch = z
  .object({
    name: z.string().min(1).max(50).optional(),
    startsOn: z.string().regex(DATE).optional(),
    endsOn: z.string().regex(DATE).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Tidak ada perubahan' });

const termBody = yearBody.extend({ academicYearId: z.string().regex(UUID) });

const termPatch = z
  .object({
    name: z.string().min(1).max(50).optional(),
    startsOn: z.string().regex(DATE).optional(),
    endsOn: z.string().regex(DATE).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Tidak ada perubahan' });

export interface AcademicDeps {
  pool: Pool;
  secret: string;
  can: Can;
}

interface YearRow {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  is_active: boolean;
}

interface TermRow {
  id: string;
  academic_year_id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  is_active: boolean;
}

function meta(request: FastifyRequest) {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

async function authorize(can: Can, request: FastifyRequest, permission: string) {
  const actor = { schoolId: request.auth.schoolId, userId: request.auth.userId };
  if (!(await can(actor, permission))) {
    throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
  }
  return actor;
}

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: string }).code === '23505';

const conflict = (error: unknown, message: string): never => {
  if (isUniqueViolation(error)) throw new DomainError('DUPLICATE', message, 409);
  throw error;
};

/** Tanggal di badan request berupa `YYYY-MM-DD`; bandingkan sebagai string ISO. */
function ensureOrder(startsOn: string, endsOn: string) {
  if (startsOn >= endsOn) {
    throw new DomainError('INVALID_RANGE', 'Tanggal mulai harus sebelum tanggal selesai', 400);
  }
}

async function findYear(client: PoolClient, id: string): Promise<YearRow> {
  const { rows } = await client.query<YearRow>(
    `select id, name, starts_on::text, ends_on::text, is_active
       from academic_years where id = $1`,
    [id],
  );
  if (!rows[0]) throw new DomainError('ACADEMIC_YEAR_NOT_FOUND', 'Tahun ajaran tidak ada', 404);
  return rows[0];
}

async function findTerm(client: PoolClient, id: string): Promise<TermRow> {
  const { rows } = await client.query<TermRow>(
    `select id, academic_year_id, name, starts_on::text, ends_on::text, is_active
       from terms where id = $1`,
    [id],
  );
  if (!rows[0]) throw new DomainError('TERM_NOT_FOUND', 'Semester tidak ada', 404);
  return rows[0];
}

export function registerAcademicRoutes(app: FastifyInstance, deps: AcademicDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/academic-years', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'academic.read');
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select id, name, starts_on::text, ends_on::text, is_active, created_at
           from academic_years order by starts_on desc`,
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.post('/v1/academic-years', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'academic.manage');
    const parsed = yearBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data tahun ajaran tidak valid', 400);
    }
    const { name, startsOn, endsOn } = parsed.data;

    const row = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client
        .query<{ id: string }>(
          `insert into academic_years (school_id, name, starts_on, ends_on)
           values ($1, $2, $3, $4) returning id`,
          [request.auth.schoolId, name, startsOn, endsOn],
        )
        .catch((error) => conflict(error, 'Nama tahun ajaran sudah dipakai'));
      const created = await findYear(client, rows[0]!.id);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'academic_year.created',
        entityType: 'academic_year',
        entityId: created.id,
        after: { name, startsOn, endsOn },
        ...meta(request),
      });
      return created;
    });

    return reply.status(201).send({ data: row });
  });

  app.patch('/v1/academic-years/:id', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'academic.manage');
    const params = idParams.safeParse(request.params);
    const parsed = yearPatch.safeParse(request.body);
    if (!params.success || !parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data tahun ajaran tidak valid', 400);
    }

    const row = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const current = await findYear(client, params.data.id);
      const next = {
        name: parsed.data.name ?? current.name,
        startsOn: parsed.data.startsOn ?? current.starts_on,
        endsOn: parsed.data.endsOn ?? current.ends_on,
      };
      ensureOrder(next.startsOn, next.endsOn);

      if (parsed.data.isActive) {
        // Partial unique index hanya mengizinkan satu tahun aktif per sekolah.
        await client.query(
          'update academic_years set is_active = false where school_id = $1 and is_active and id <> $2',
          [request.auth.schoolId, current.id],
        );
      }

      await client
        .query(
          `update academic_years
              set name = $2, starts_on = $3, ends_on = $4,
                  is_active = coalesce($5, is_active)
            where id = $1`,
          [current.id, next.name, next.startsOn, next.endsOn, parsed.data.isActive ?? null],
        )
        .catch((error) => conflict(error, 'Nama tahun ajaran sudah dipakai'));
      const updated = await findYear(client, current.id);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'academic_year.updated',
        entityType: 'academic_year',
        entityId: current.id,
        before: { name: current.name, startsOn: current.starts_on, endsOn: current.ends_on },
        after: next,
        ...meta(request),
      });
      return updated;
    });

    return reply.send({ data: row });
  });

  app.get('/v1/terms', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'academic.read');
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter daftar semester tidak valid', 400);
    }
    const { academicYearId, limit, offset } = parsed.data;

    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select id, academic_year_id, name, starts_on::text, ends_on::text, is_active
           from terms
          where ($1::uuid is null or academic_year_id = $1)
          order by starts_on
          limit $2 offset $3`,
        [academicYearId ?? null, limit, offset],
      );
      return rows;
    });
    return reply.send({ data: rows, meta: { limit, offset, count: rows.length } });
  });

  app.post('/v1/terms', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'academic.manage');
    const parsed = termBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data semester tidak valid', 400);
    }
    const { academicYearId, name, startsOn, endsOn } = parsed.data;

    const row = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const year = await findYear(client, academicYearId);
      if (startsOn < year.starts_on || endsOn > year.ends_on) {
        throw new DomainError(
          'TERM_OUTSIDE_YEAR',
          'Semester harus berada di dalam rentang tahun ajaran',
          400,
        );
      }
      const { rows } = await client
        .query<{ id: string }>(
          `insert into terms (school_id, academic_year_id, name, starts_on, ends_on)
           values ($1, $2, $3, $4, $5) returning id`,
          [request.auth.schoolId, academicYearId, name, startsOn, endsOn],
        )
        .catch((error) => conflict(error, 'Nama semester sudah dipakai'));
      const created = await findTerm(client, rows[0]!.id);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'term.created',
        entityType: 'term',
        entityId: created.id,
        after: { academicYearId, name, startsOn, endsOn },
        ...meta(request),
      });
      return created;
    });

    return reply.status(201).send({ data: row });
  });

  app.patch('/v1/terms/:id', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'academic.manage');
    const params = idParams.safeParse(request.params);
    const parsed = termPatch.safeParse(request.body);
    if (!params.success || !parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data semester tidak valid', 400);
    }

    const row = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const current = await findTerm(client, params.data.id);
      const next = {
        name: parsed.data.name ?? current.name,
        startsOn: parsed.data.startsOn ?? current.starts_on,
        endsOn: parsed.data.endsOn ?? current.ends_on,
      };
      ensureOrder(next.startsOn, next.endsOn);
      const year = await findYear(client, current.academic_year_id);
      if (next.startsOn < year.starts_on || next.endsOn > year.ends_on) {
        throw new DomainError(
          'TERM_OUTSIDE_YEAR',
          'Semester harus berada di dalam rentang tahun ajaran',
          400,
        );
      }

      await client
        .query(
          `update terms
              set name = $2, starts_on = $3, ends_on = $4,
                  is_active = coalesce($5, is_active)
            where id = $1`,
          [current.id, next.name, next.startsOn, next.endsOn, parsed.data.isActive ?? null],
        )
        .catch((error) => conflict(error, 'Nama semester sudah dipakai'));
      const updated = await findTerm(client, current.id);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'term.updated',
        entityType: 'term',
        entityId: current.id,
        before: { name: current.name, startsOn: current.starts_on, endsOn: current.ends_on },
        after: next,
        ...meta(request),
      });
      return updated;
    });

    return reply.send({ data: row });
  });
}
