import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { requireAuth } from '../auth/guard.js';
import type { Can } from './can.js';
import {
  UUID_RE,
  createSubRoleBody,
  getSubRole,
  isPgError,
  listSubRoles,
  replaceSubRolePermissions,
  updateSubRoleBody,
  validatePermissions,
} from './catalog.js';

const UUID = UUID_RE;

const params = z.object({ id: z.string().regex(UUID) });
const subRoleParams = params.extend({ code: z.string().min(1).max(50) });
const assignSubRoleBody = z.union([
  z.object({ subRoleId: z.string().regex(UUID) }),
  z.object({ code: z.string().min(1).max(50) }),
]);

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

async function findAssignableSubRole(
  client: {
    query: <T extends { id: string; code: string; applies_to: string }>(
      sql: string,
      params?: unknown[],
    ) => Promise<{ rows: T[] }>;
  },
  selector: { subRoleId: string } | { code: string },
) {
  const { rows } =
    'subRoleId' in selector
      ? await client.query<{ id: string; code: string; applies_to: string }>(
          'select id, code, applies_to from sub_roles where id = $1',
          [selector.subRoleId],
        )
      : await client.query<{ id: string; code: string; applies_to: string }>(
          'select id, code, applies_to from sub_roles where code = $1 limit 1',
          [selector.code],
        );
  return rows[0];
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

  app.get('/v1/roles', { preHandler: guard }, async (request, reply) => {
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{ role: string; permission_code: string }>(
        'select role, permission_code from role_permissions order by role, permission_code',
      );
      const grouped = new Map<string, string[]>();
      for (const row of rows) {
        const list = grouped.get(row.role) ?? [];
        list.push(row.permission_code);
        grouped.set(row.role, list);
      }
      return [...grouped].map(([role, permissions]) => ({ role, permissions }));
    });
    return reply.send({ data: rows });
  });

  app.get('/v1/sub-roles', { preHandler: guard }, async (request, reply) => {
    const rows = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      listSubRoles(client),
    );
    return reply.send({ data: rows });
  });

  app.post('/v1/sub-roles', { preHandler: guard }, async (request, reply) => {
    const body = createSubRoleBody.safeParse(request.body);
    if (!body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data sub-role tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'role.manage');
    const input = body.data;

    const created = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const permissions = await validatePermissions(client, input.permissions);
      const conflict = await client.query('select 1 from sub_roles where code = $1', [input.code]);
      if (conflict.rowCount) {
        throw new DomainError('SUB_ROLE_CODE_TAKEN', 'Kode sub-role sudah dipakai', 409);
      }
      try {
        const { rows } = await client.query<{ id: string }>(
          `insert into sub_roles (school_id, code, name, applies_to, created_by)
           values ($1, $2, $3, $4, $5)
           returning id`,
          [request.auth.schoolId, input.code, input.name, input.applies_to, actor.userId],
        );
        const id = rows[0]!.id;
        await replaceSubRolePermissions(client, id, permissions);
        await writeAudit(client, {
          schoolId: request.auth.schoolId,
          actorUserId: actor.userId,
          action: 'sub_role.created',
          entityType: 'sub_role',
          entityId: id,
          after: {
            code: input.code,
            name: input.name,
            applies_to: input.applies_to,
            permissions,
          },
          ...meta(request),
        });
        return getSubRole(client, id);
      } catch (error) {
        if (isPgError(error, '23505')) {
          throw new DomainError('SUB_ROLE_CODE_TAKEN', 'Kode sub-role sudah dipakai', 409);
        }
        throw error;
      }
    });

    return reply.status(201).send({ data: created });
  });

  app.patch('/v1/sub-roles/:id', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    const body = updateSubRoleBody.safeParse(request.body);
    if (!parsed.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data sub-role tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'role.manage');

    const updated = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const before = await getSubRole(client, parsed.data.id);
      if (!before) throw new DomainError('SUB_ROLE_NOT_FOUND', 'Sub-role tidak ditemukan', 404);
      if (before.scope === 'global') {
        throw new DomainError(
          'SUB_ROLE_GLOBAL_READONLY',
          'Sub-role global hanya dapat diubah platform',
          403,
        );
      }
      const permissions =
        body.data.permissions === undefined
          ? undefined
          : await validatePermissions(client, body.data.permissions);
      if (body.data.name !== undefined) {
        await client.query('update sub_roles set name = $1 where id = $2', [
          body.data.name,
          parsed.data.id,
        ]);
      }
      if (permissions !== undefined) {
        await replaceSubRolePermissions(client, parsed.data.id, permissions);
      }
      const after = await getSubRole(client, parsed.data.id);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'sub_role.updated',
        entityType: 'sub_role',
        entityId: parsed.data.id,
        before,
        after,
        ...meta(request),
      });
      return after;
    });
    if (body.data.permissions !== undefined) deps.can.invalidateAll();
    return reply.send({ data: updated });
  });

  app.delete('/v1/sub-roles/:id', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'ID sub-role tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'role.manage');

    const removed = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const before = await getSubRole(client, parsed.data.id);
      if (!before) throw new DomainError('SUB_ROLE_NOT_FOUND', 'Sub-role tidak ditemukan', 404);
      if (before.scope === 'global') {
        throw new DomainError(
          'SUB_ROLE_GLOBAL_READONLY',
          'Sub-role global hanya dapat dihapus platform',
          403,
        );
      }
      const assigned = await client.query(
        'select 1 from user_sub_roles where sub_role_id = $1 limit 1',
        [parsed.data.id],
      );
      if (assigned.rowCount) {
        throw new DomainError(
          'SUB_ROLE_IN_USE',
          'Sub-role masih dipakai pengguna dan tidak dapat dihapus',
          409,
        );
      }
      try {
        await client.query('delete from sub_roles where id = $1', [parsed.data.id]);
      } catch (error) {
        if (isPgError(error, '23503')) {
          throw new DomainError(
            'SUB_ROLE_IN_USE',
            'Sub-role masih dipakai pengguna dan tidak dapat dihapus',
            409,
          );
        }
        throw error;
      }
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'sub_role.deleted',
        entityType: 'sub_role',
        entityId: parsed.data.id,
        before,
        ...meta(request),
      });
      return before;
    });
    deps.can.invalidateAll();
    return reply.send({ data: removed });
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
      const subRoles = await client.query<{
        id: string;
        code: string;
        name: string;
        applies_to: string;
        scope: 'global' | 'school';
      }>(
        `select sr.id, sr.code, sr.name, sr.applies_to,
                case when sr.school_id is null then 'global' else 'school' end as scope
           from user_sub_roles usr
           join sub_roles sr on sr.id = usr.sub_role_id
          where usr.user_id = $1
          order by sr.code, sr.id`,
        [user.id],
      );
      const subRolePermissions = await client.query<{ permission_code: string }>(
        `select distinct srp.permission_code
           from user_sub_roles usr
           join sub_role_permissions srp on srp.sub_role_id = usr.sub_role_id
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
        subRoles: subRoles.rows.map((row) => row.code),
        subRolesDetail: subRoles.rows,
        rolePermissions: rolePermissions.rows.map((row) => row.permission_code),
        subRolePermissions: subRolePermissions.rows.map((row) => row.permission_code),
        assignments: assignments.rows,
      };
    });

    return reply.send({ data });
  });

  app.post('/v1/users/:id/sub-roles', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    const body = assignSubRoleBody.safeParse(request.body);
    if (!parsed.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data sub-role tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'role.manage');

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const user = await findUser(client, parsed.data.id);
      const catalog = await findAssignableSubRole(client, body.data);
      if (!catalog || catalog.applies_to !== user.role) {
        throw new DomainError(
          'SUB_ROLE_UNKNOWN',
          'Sub-role tidak berlaku untuk peran pengguna',
          400,
        );
      }

      const { rowCount } = await client.query(
        `insert into user_sub_roles (school_id, user_id, sub_role_id, created_by)
         values ($1, $2, $3, $4) on conflict do nothing`,
        [request.auth.schoolId, user.id, catalog.id, actor.userId],
      );
      if (rowCount) {
        await writeAudit(client, {
          schoolId: request.auth.schoolId,
          actorUserId: actor.userId,
          action: 'user.sub_role_added',
          entityType: 'user',
          entityId: user.id,
          after: { subRole: catalog.code, subRoleId: catalog.id },
          ...meta(request),
        });
      }
      return {
        userId: user.id,
        subRole: catalog.code,
        subRoleId: catalog.id,
        created: Boolean(rowCount),
      };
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
      const catalog = UUID.test(parsed.data.code)
        ? (
            await client.query<{ id: string; code: string }>(
              'select id, code from sub_roles where id = $1',
              [parsed.data.code],
            )
          ).rows[0]
        : (
            await client.query<{ id: string; code: string }>(
              'select id, code from sub_roles where code = $1 limit 1',
              [parsed.data.code],
            )
          ).rows[0];
      if (!catalog) {
        throw new DomainError('SUB_ROLE_NOT_ASSIGNED', 'Sub-role tidak terpasang', 404);
      }
      const { rowCount } = await client.query(
        `delete from user_sub_roles
          where school_id = $1 and user_id = $2 and sub_role_id = $3`,
        [request.auth.schoolId, user.id, catalog.id],
      );
      if (!rowCount) {
        throw new DomainError('SUB_ROLE_NOT_ASSIGNED', 'Sub-role tidak terpasang', 404);
      }
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'user.sub_role_removed',
        entityType: 'user',
        entityId: user.id,
        before: { subRole: catalog.code, subRoleId: catalog.id },
        ...meta(request),
      });
      return { userId: user.id, subRole: catalog.code, subRoleId: catalog.id };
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
    const windowStart = input.validFrom ? new Date(input.validFrom) : new Date();
    if (input.validTo && new Date(input.validTo).getTime() <= windowStart.getTime()) {
      throw new DomainError('VALIDATION_ERROR', 'Waktu selesai harus setelah waktu mulai', 400);
    }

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
