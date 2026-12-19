import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requirePlatformAuth } from '../auth/guard.js';
import { withPlatform } from '../db.js';
import { DomainError } from '../errors.js';
import { requirePlatformAccess, type AccessVerifier } from '../platform/access.js';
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

const params = z.object({ id: z.string().regex(UUID_RE) });

export interface PlatformRbacDeps {
  pool: Pool;
  secret: string;
  access: AccessVerifier;
  can?: Can;
}

function meta(request: FastifyRequest) {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

async function roleMatrix(client: PoolClient) {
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
}

export function registerPlatformRbacRoutes(app: FastifyInstance, deps: PlatformRbacDeps): void {
  const guard = requirePlatformAuth({ pool: deps.pool, secret: deps.secret });
  const preHandler = [requirePlatformAccess(deps.access), guard];

  app.get('/v1/platform/permissions', { preHandler }, async (_request, reply) => {
    const rows = await withPlatform(deps.pool, (client) =>
      client.query('select code, module, description from permissions order by code'),
    );
    return reply.send({ data: rows.rows });
  });

  app.get('/v1/platform/roles', { preHandler }, async (_request, reply) => {
    const rows = await withPlatform(deps.pool, (client) => roleMatrix(client));
    return reply.send({ data: rows });
  });

  app.get('/v1/platform/sub-roles', { preHandler }, async (_request, reply) => {
    const rows = await withPlatform(deps.pool, (client) => listSubRoles(client, 'global'));
    return reply.send({ data: rows });
  });

  app.post('/v1/platform/sub-roles', { preHandler }, async (request, reply) => {
    const body = createSubRoleBody.safeParse(request.body);
    if (!body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data sub-role tidak valid', 400);
    }
    const input = body.data;

    const created = await withPlatform(deps.pool, async (client) => {
      const permissions = await validatePermissions(client, input.permissions);
      const conflict = await client.query(
        'select 1 from sub_roles where school_id is null and code = $1',
        [input.code],
      );
      if (conflict.rowCount) {
        throw new DomainError('SUB_ROLE_CODE_TAKEN', 'Kode sub-role global sudah dipakai', 409);
      }
      try {
        const { rows } = await client.query<{ id: string }>(
          `insert into sub_roles (school_id, code, name, applies_to, created_by)
           values (null, $1, $2, $3, $4)
           returning id`,
          [input.code, input.name, input.applies_to, request.platform.userId],
        );
        const id = rows[0]!.id;
        await replaceSubRolePermissions(client, id, permissions);
        await writeAudit(client, {
          schoolId: null,
          actorUserId: request.platform.userId,
          action: 'sub_role.created',
          entityType: 'sub_role',
          entityId: id,
          after: {
            code: input.code,
            name: input.name,
            applies_to: input.applies_to,
            permissions,
            scope: 'global',
          },
          ...meta(request),
        });
        return getSubRole(client, id);
      } catch (error) {
        if (isPgError(error, '23505')) {
          throw new DomainError('SUB_ROLE_CODE_TAKEN', 'Kode sub-role global sudah dipakai', 409);
        }
        throw error;
      }
    });

    return reply.status(201).send({ data: created });
  });

  app.patch('/v1/platform/sub-roles/:id', { preHandler }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    const body = updateSubRoleBody.safeParse(request.body);
    if (!parsed.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data sub-role tidak valid', 400);
    }

    const updated = await withPlatform(deps.pool, async (client) => {
      const before = await getSubRole(client, parsed.data.id);
      if (!before)
        throw new DomainError('SUB_ROLE_NOT_FOUND', 'Sub-role global tidak ditemukan', 404);
      const permissions =
        body.data.permissions === undefined
          ? undefined
          : await validatePermissions(client, body.data.permissions);
      if (body.data.name !== undefined) {
        await client.query('update sub_roles set name = $1 where id = $2 and school_id is null', [
          body.data.name,
          parsed.data.id,
        ]);
      }
      if (permissions !== undefined) {
        await replaceSubRolePermissions(client, parsed.data.id, permissions);
      }
      const after = await getSubRole(client, parsed.data.id);
      await writeAudit(client, {
        schoolId: null,
        actorUserId: request.platform.userId,
        action: 'sub_role.updated',
        entityType: 'sub_role',
        entityId: parsed.data.id,
        before,
        after,
        ...meta(request),
      });
      return after;
    });
    if (body.data.permissions !== undefined) deps.can?.invalidateAll();
    return reply.send({ data: updated });
  });

  app.delete('/v1/platform/sub-roles/:id', { preHandler }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'ID sub-role tidak valid', 400);
    }

    const removed = await withPlatform(deps.pool, async (client) => {
      const before = await getSubRole(client, parsed.data.id);
      if (!before)
        throw new DomainError('SUB_ROLE_NOT_FOUND', 'Sub-role global tidak ditemukan', 404);
      try {
        await client.query('delete from sub_roles where id = $1 and school_id is null', [
          parsed.data.id,
        ]);
      } catch (error) {
        if (isPgError(error, '23503')) {
          throw new DomainError(
            'SUB_ROLE_IN_USE',
            'Sub-role global masih dipakai pengguna dan tidak dapat dihapus',
            409,
          );
        }
        throw error;
      }
      await writeAudit(client, {
        schoolId: null,
        actorUserId: request.platform.userId,
        action: 'sub_role.deleted',
        entityType: 'sub_role',
        entityId: parsed.data.id,
        before,
        ...meta(request),
      });
      return before;
    });
    deps.can?.invalidateAll();
    return reply.send({ data: removed });
  });
}
