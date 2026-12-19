import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DomainError } from '../errors.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TENANT_ROLES = [
  'school_admin',
  'principal',
  'teacher_staff',
  'student',
  'guardian',
] as const;

const permissionsSchema = z.array(z.string().trim().min(1).max(100)).max(200);

export const createSubRoleBody = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{1,49}$/),
  name: z.string().trim().min(1).max(100),
  applies_to: z.enum(TENANT_ROLES).default('teacher_staff'),
  permissions: permissionsSchema.default([]),
});

export const updateSubRoleBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    permissions: permissionsSchema.optional(),
  })
  .refine((value) => value.name !== undefined || value.permissions !== undefined, {
    message: 'Tidak ada perubahan',
  });

export interface SubRoleView {
  id: string;
  code: string;
  name: string;
  applies_to: string;
  scope: 'global' | 'school';
  permissions: string[];
}

const VIEW_SELECT = `
  select sr.id, sr.code, sr.name, sr.applies_to,
         case when sr.school_id is null then 'global' else 'school' end as scope,
         coalesce(
           array_agg(srp.permission_code order by srp.permission_code)
             filter (where srp.permission_code is not null),
           '{}'::text[]
         ) as permissions
    from sub_roles sr
    left join sub_role_permissions srp on srp.sub_role_id = sr.id`;

export function normalizePermissions(input: string[]): string[] {
  return [...new Set(input.map((item) => item.trim()))].sort();
}

export async function listSubRoles(
  client: PoolClient,
  scope: 'visible' | 'global' = 'visible',
): Promise<SubRoleView[]> {
  const filter = scope === 'global' ? 'where sr.school_id is null' : '';
  const { rows } = await client.query<SubRoleView>(
    `${VIEW_SELECT}
     ${filter}
     group by sr.id
     order by (sr.school_id is null) desc, sr.code, sr.id`,
  );
  return rows;
}

export async function getSubRole(client: PoolClient, id: string): Promise<SubRoleView | undefined> {
  const { rows } = await client.query<SubRoleView>(
    `${VIEW_SELECT}
      where sr.id = $1
      group by sr.id`,
    [id],
  );
  return rows[0];
}

export async function validatePermissions(
  client: PoolClient,
  permissions: string[],
): Promise<string[]> {
  const normalized = normalizePermissions(permissions);
  if (normalized.length === 0) return normalized;
  const { rows } = await client.query<{ code: string }>(
    'select code from permissions where code = any($1::text[])',
    [normalized],
  );
  const known = new Set(rows.map((row) => row.code));
  const unknown = normalized.filter((code) => !known.has(code));
  if (unknown.length > 0) {
    throw new DomainError(
      'PERMISSION_UNKNOWN',
      `Permission tidak dikenal: ${unknown.join(', ')}`,
      400,
    );
  }
  return normalized;
}

export async function replaceSubRolePermissions(
  client: PoolClient,
  subRoleId: string,
  permissions: string[],
): Promise<void> {
  await client.query('delete from sub_role_permissions where sub_role_id = $1', [subRoleId]);
  if (permissions.length > 0) {
    await client.query(
      `insert into sub_role_permissions (sub_role_id, permission_code)
       select $1, unnest($2::text[])`,
      [subRoleId, permissions],
    );
  }
}

export function isPgError(error: unknown, code: string): boolean {
  return (error as { code?: string }).code === code;
}
