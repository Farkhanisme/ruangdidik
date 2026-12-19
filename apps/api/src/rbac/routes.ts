import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { requireAuth } from '../auth/guard.js';
import type { Can } from './can.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const params = z.object({ id: z.string().regex(UUID) });
const subRoleParams = params.extend({ code: z.string().min(1).max(50) });
const subRoleBody = z.object({ code: z.string().min(1).max(50) });

const RESOURCE_TYPES = ['school', 'fund_component', 'class', 'subject'] as const;

const assignmentBody = z
  .object({
    userId: z.string().regex(UUID),
    permission: z.string().min(1).max(100),
    effect: z.enum(['grant', 'deny']).default('grant'),
    resourceType: z.enum(RESOURCE_TYPES),
    resourceId: z.string().regex(UUID).optional(),
    validFrom: z.string().datetime().optional(),
    validTo: z.string().datetime().optional(),
  })
  .refine((value) => (value.resourceType === 'school') === (value.resourceId === undefined), {
    message: 'resourceId wajib untuk resource non-sekolah dan harus kosong untuk school',
  });

export interface RbacDeps {
  pool: Pool;
  secret: string;
  can: Can;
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

async function findUser(
  client: {
    query: (sql: string, params?: unknown[]) => Promise<{ rows: { id: string; role: string }[] }>;
  },
  userId: string,
) {
  const { rows } = await client.query(
    `select u.id, r.role
       from users u
       left join user_roles r on r.user_id = u.id
      where u.id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) throw new DomainError('USER_NOT_FOUND', 'Pengguna tidak ditemukan', 404);
  if (!row.role) throw new DomainError('USER_WITHOUT_ROLE', 'Pengguna belum memiliki peran', 400);
  return row;
}

export function registerRbacRoutes(app: FastifyInstance, deps: RbacDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/permissions', { preHandler: guard }, async (request, reply) => {
    // Katalog referensi; cukup terautentikasi sebagai pengguna tenant.
    const rows = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      client.query('select code, module, description from permissions order by code'),
    );
    return reply.send({ data: rows.rows });
  });

  app.get('/v1/sub-roles', { preHandler: guard }, async (request, reply) => {
    const rows = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      client.query('select code, name, applies_to from sub_role_catalog order by code'),
    );
    return reply.send({ data: rows.rows });
  });

  app.get('/v1/users/:id/permissions', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'ID pengguna tidak valid', 400);
    // Setiap pengguna boleh melihat izin efektif miliknya sendiri.
    if (parsed.data.id !== request.auth.userId) {
      await authorize(deps.can, request, 'user.read');
    }

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const user = await findUser(client, parsed.data.id);
      const rolePermissions = await client.query<{ permission_code: string }>(
        'select permission_code from role_permissions where role = $1 order by permission_code',
        [user.role],
      );
      const subRoles = await client.query<{ sub_role_code: string }>(
        'select sub_role_code from user_sub_roles where user_id = $1 order by sub_role_code',
        [user.id],
      );
      const subRolePermissions = await client.query<{ permission_code: string }>(
        `select distinct srp.permission_code
           from user_sub_roles usr
           join sub_role_permissions srp on srp.sub_role_code = usr.sub_role_code
          where usr.user_id = $1
          order by srp.permission_code`,
        [user.id],
      );
      const assignments = await client.query(
        `select id, permission_code, effect, resource_type, resource_id, valid_from, valid_to
           from assignments where user_id = $1 order by created_at`,
        [user.id],
      );
      return {
        userId: user.id,
        role: user.role,
        subRoles: subRoles.rows.map((row) => row.sub_role_code),
        rolePermissions: rolePermissions.rows.map((row) => row.permission_code),
        subRolePermissions: subRolePermissions.rows.map((row) => row.permission_code),
        assignments: assignments.rows,
      };
    });

    return reply.send({ data });
  });

  app.post('/v1/users/:id/sub-roles', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    const body = subRoleBody.safeParse(request.body);
    if (!parsed.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data sub-role tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'role.manage');
    const { code } = body.data;

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const user = await findUser(client, parsed.data.id);
      const { rows } = await client.query<{ applies_to: string }>(
        'select applies_to from sub_role_catalog where code = $1',
        [code],
      );
      const catalog = rows[0];
      if (!catalog || catalog.applies_to !== user.role) {
        throw new DomainError(
          'SUB_ROLE_UNKNOWN',
          'Sub-role tidak berlaku untuk peran pengguna',
          400,
        );
      }

      const { rowCount } = await client.query(
        `insert into user_sub_roles (school_id, user_id, sub_role_code, created_by)
         values ($1, $2, $3, $4) on conflict do nothing`,
        [request.auth.schoolId, user.id, code, actor.userId],
      );
      if (rowCount) {
        await writeAudit(client, {
          schoolId: request.auth.schoolId,
          actorUserId: actor.userId,
          action: 'user.sub_role_added',
          entityType: 'user',
          entityId: user.id,
          after: { subRole: code },
          ...meta(request),
        });
      }
      return { userId: user.id, subRole: code, created: Boolean(rowCount) };
    });

    deps.can.invalidate(parsed.data.id);
    return reply.status(result.created ? 201 : 200).send({ data: result });
  });

  app.delete('/v1/users/:id/sub-roles/:code', { preHandler: guard }, async (request, reply) => {
    const parsed = subRoleParams.safeParse(request.params);
    if (!parsed.success)
      throw new DomainError('VALIDATION_ERROR', 'Data sub-role tidak valid', 400);
    const actor = await authorize(deps.can, request, 'role.manage');

    const removed = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const user = await findUser(client, parsed.data.id);
      const { rowCount } = await client.query(
        'delete from user_sub_roles where school_id = $1 and user_id = $2 and sub_role_code = $3',
        [request.auth.schoolId, user.id, parsed.data.code],
      );
      if (!rowCount)
        throw new DomainError('SUB_ROLE_NOT_ASSIGNED', 'Sub-role tidak terpasang', 404);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'user.sub_role_removed',
        entityType: 'user',
        entityId: user.id,
        before: { subRole: parsed.data.code },
        ...meta(request),
      });
      return { userId: user.id, subRole: parsed.data.code };
    });

    deps.can.invalidate(parsed.data.id);
    return reply.send({ data: removed });
  });

  app.post('/v1/assignments', { preHandler: guard }, async (request, reply) => {
    const body = assignmentBody.safeParse(request.body);
    if (!body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data penugasan tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'role.manage');
    const input = body.data;

    const created = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const user = await findUser(client, input.userId);
      const permission = await client.query('select 1 from permissions where code = $1', [
        input.permission,
      ]);
      if (!permission.rowCount) {
        throw new DomainError('PERMISSION_UNKNOWN', 'Permission tidak dikenal', 400);
      }
      if (input.resourceType !== 'school') {
        const table =
          input.resourceType === 'fund_component'
            ? 'fund_components'
            : input.resourceType === 'class'
              ? 'classes'
              : 'subjects';
        const resource = await client.query(`select 1 from ${table} where id = $1`, [
          input.resourceId,
        ]);
        if (!resource.rowCount) {
          throw new DomainError(
            'RESOURCE_NOT_FOUND',
            'Resource assignment tidak ditemukan di sekolah',
            400,
          );
        }
      }

      const { rows } = await client.query<{ id: string }>(
        `insert into assignments
           (school_id, user_id, permission_code, effect, resource_type, resource_id,
            valid_from, valid_to, created_by)
         values ($1, $2, $3, $4, $5, $6, coalesce($7::timestamptz, now()), $8, $9)
         returning id`,
        [
          request.auth.schoolId,
          user.id,
          input.permission,
          input.effect,
          input.resourceType,
          input.resourceId ?? null,
          input.validFrom ?? null,
          input.validTo ?? null,
          actor.userId,
        ],
      );
      const id = rows[0]!.id;

      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'assignment.created',
        entityType: 'assignment',
        entityId: id,
        after: {
          userId: user.id,
          permission: input.permission,
          effect: input.effect,
          resourceType: input.resourceType,
          resourceId: input.resourceId ?? null,
        },
        ...meta(request),
      });

      return { id, ...input };
    });

    deps.can.invalidate(input.userId);
    return reply.status(201).send({ data: created });
  });

  app.delete('/v1/assignments/:id', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'ID penugasan tidak valid', 400);
    const actor = await authorize(deps.can, request, 'role.manage');

    const removed = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{ id: string; user_id: string }>(
        'delete from assignments where id = $1 returning id, user_id',
        [parsed.data.id],
      );
      const row = rows[0];
      if (!row) throw new DomainError('ASSIGNMENT_NOT_FOUND', 'Penugasan tidak ditemukan', 404);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'assignment.deleted',
        entityType: 'assignment',
        entityId: row.id,
        ...meta(request),
      });
      return { id: row.id, userId: row.user_id };
    });

    deps.can.invalidate(removed.userId);
    return reply.send({ data: removed });
  });
}
