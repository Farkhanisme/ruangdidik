import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db.js';
import { decide, type AssignmentRow, type Resource } from './decide.js';

export interface Actor {
  schoolId: string;
  userId: string;
}

interface Grants {
  rolePermissions: string[];
  subRolePermissions: string[];
  assignments: AssignmentRow[];
}

/**
 * shortcut: sub-role belum punya scope resolver (butuh tabel akademik, T3.x);
 * sementara permission sub-role berlaku untuk seluruh sekolah.
 */
export async function loadGrants(client: PoolClient, userId: string): Promise<Grants> {
  const role = await client.query<{ permission_code: string }>(
    `select rp.permission_code
       from user_roles ur
       join role_permissions rp on rp.role = ur.role
      where ur.user_id = $1`,
    [userId],
  );
  const subRole = await client.query<{ permission_code: string }>(
    `select srp.permission_code
       from user_sub_roles usr
       join sub_role_permissions srp on srp.sub_role_id = usr.sub_role_id
      where usr.user_id = $1`,
    [userId],
  );
  const assignments = await client.query<{
    permission_code: string;
    effect: 'grant' | 'deny';
    resource_type: string;
    resource_id: string | null;
    valid_from: Date;
    valid_to: Date | null;
  }>(
    `select permission_code, effect, resource_type, resource_id, valid_from, valid_to
       from assignments
      where user_id = $1 and (valid_to is null or valid_to > now())`,
    [userId],
  );

  return {
    rolePermissions: role.rows.map((row) => row.permission_code),
    subRolePermissions: subRole.rows.map((row) => row.permission_code),
    assignments: assignments.rows.map((row) => ({
      permissionCode: row.permission_code,
      effect: row.effect,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      validFrom: row.valid_from,
      validTo: row.valid_to,
    })),
  };
}

export interface CanDeps {
  pool: Pool;
  /** Detik; 0 mematikan cache (dipakai tes yang butuh pembacaan segar). */
  ttlSeconds?: number;
  now?: () => Date;
}

export interface Can {
  (actor: Actor, permission: string, resource?: Resource): Promise<boolean>;
  invalidate(userId: string): void;
  invalidateAll(): void;
}

/**
 * Cache keputusan per proses (satu instance API). `invalidate` wajib dipanggil
 * setiap kali role/sub-role/assignment berubah.
 * shortcut: cache lokal, pindah ke Redis bila API dijalankan lebih dari satu proses.
 */
export function createCan(deps: CanDeps): Can {
  const ttl = deps.ttlSeconds ?? 60;
  const now = deps.now ?? (() => new Date());
  const cache = new Map<string, { allowed: boolean; expiresAt: number }>();

  const keyOf = (actor: Actor, permission: string, resource: Resource) =>
    `${actor.userId}:${permission}:${resource.type}:${resource.id ?? ''}`;

  const can = (async (
    actor: Actor,
    permission: string,
    resource: Resource = { type: 'school' },
  ) => {
    const key = keyOf(actor, permission, resource);
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now().getTime()) return hit.allowed;

    const grants = await withTenant(deps.pool, actor.schoolId, (client) =>
      loadGrants(client, actor.userId),
    );
    const allowed = decide({
      permission,
      resource,
      rolePermissions: grants.rolePermissions,
      subRolePermissions: grants.subRolePermissions,
      assignments: grants.assignments,
      now: now(),
    });

    if (ttl > 0) cache.set(key, { allowed, expiresAt: now().getTime() + ttl * 1000 });
    return allowed;
  }) as Can;

  can.invalidate = (userId: string) => {
    for (const key of cache.keys()) {
      if (key.startsWith(`${userId}:`)) cache.delete(key);
    }
  };
  can.invalidateAll = () => {
    cache.clear();
  };

  return can;
}
