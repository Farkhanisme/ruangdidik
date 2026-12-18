import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from './auth/password.js';
import { appDatabaseUrl } from './db.js';
import { createCan, loadGrants, type Can } from './rbac/can.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // CI menyuntik env langsung.
}

const ownerUrl = process.env.DATABASE_URL;
const appPassword = process.env.APP_RW_PASSWORD;
if (!ownerUrl || !appPassword) throw new Error('DATABASE_URL / APP_RW_PASSWORD belum diisi');

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const code = `R${id}`;
const otherCode = `Q${id}`;
const PERMISSION = `finance.expense.${id}`;

let schoolId: string;
let otherSchoolId: string;
let adminId: string;
let teacherId: string;
let outsiderId: string;
let fresh: Can;
let cached: Can;

beforeAll(async () => {
  const hash = await hashPassword('kata-sandi-uji-123');

  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant RBAC', 'MTs') returning id",
      [code],
    )
  ).rows[0].id;
  otherSchoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant RBAC Lain', 'MTs') returning id",
      [otherCode],
    )
  ).rows[0].id;

  const insert = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, hash, username],
      )
    ).rows[0].id;

  adminId = await insert(schoolId, `rbac_admin_${id}`);
  teacherId = await insert(schoolId, `rbac_guru_${id}`);
  outsiderId = await insert(otherSchoolId, `rbac_lain_${id}`);

  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'teacher_staff'), ($4, $5, 'school_admin')",
    [schoolId, adminId, teacherId, otherSchoolId, outsiderId],
  );
  await owner.query(
    `insert into permissions (code, module) values ($1, 'finance') on conflict do nothing`,
    [PERMISSION],
  );

  fresh = createCan({ pool: db, ttlSeconds: 0 });
  cached = createCan({ pool: db, ttlSeconds: 60 });
});

afterAll(async () => {
  const ids = [[schoolId, otherSchoolId]];
  await owner.query('delete from assignments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from assignments where permission_code = $1', [PERMISSION]);
  await owner.query('delete from sub_role_permissions where permission_code = $1', [PERMISSION]);
  await owner.query('delete from user_sub_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await owner.query('delete from permissions where code = $1', [PERMISSION]);
  await owner.end();
  await db.end();
});

describe('can()', () => {
  it('membaca permission dari role dan menolak peran tanpa izin', async () => {
    expect(await fresh({ schoolId, userId: adminId }, 'user.create')).toBe(true);
    expect(await fresh({ schoolId, userId: teacherId }, 'user.create')).toBe(false);
    expect(await fresh({ schoolId, userId: adminId }, 'finance.expense.approve')).toBe(false);
  });

  it('menghormati assignment grant dan deny, serta masa berlaku', async () => {
    await owner.query(
      `insert into assignments (school_id, user_id, permission_code, effect, resource_type)
       values ($1, $2, $3, 'grant', 'school'), ($1, $4, $3, 'grant', 'school')`,
      [schoolId, teacherId, PERMISSION, adminId],
    );

    expect(await fresh({ schoolId, userId: teacherId }, PERMISSION)).toBe(true);

    // Deny menang atas grant role.
    await owner.query(
      `insert into assignments (school_id, user_id, permission_code, effect, resource_type)
       values ($1, $2, 'user.create', 'deny', 'school')`,
      [schoolId, adminId],
    );
    expect(await fresh({ schoolId, userId: adminId }, 'user.create')).toBe(false);

    // Assignment kedaluwarsa tidak dihitung.
    await owner.query(`delete from assignments where school_id = $1`, [schoolId]);
    await owner.query(
      `insert into assignments (school_id, user_id, permission_code, effect, resource_type, valid_from, valid_to)
       values ($1, $2, $3, 'grant', 'school', now() - interval '2 days', now() - interval '1 day')`,
      [schoolId, teacherId, PERMISSION],
    );
    expect(await fresh({ schoolId, userId: teacherId }, PERMISSION)).toBe(false);
  });

  it('assignment pada satu resource tidak memenuhi pemeriksaan level sekolah', async () => {
    const resourceId = randomUUID();
    await owner.query(
      `insert into assignments (school_id, user_id, permission_code, effect, resource_type, resource_id)
       values ($1, $2, $3, 'grant', 'fund_component', $4)`,
      [schoolId, teacherId, PERMISSION, resourceId],
    );

    expect(await fresh({ schoolId, userId: teacherId }, PERMISSION)).toBe(false);
    expect(
      await fresh({ schoolId, userId: teacherId }, PERMISSION, {
        type: 'fund_component',
        id: resourceId,
      }),
    ).toBe(true);
  });

  it('tidak membaca role atau assignment tenant lain', async () => {
    const { withTenant } = await import('./db.js');

    const other = await withTenant(db, otherSchoolId, (client) => loadGrants(client, outsiderId));
    expect(other.assignments).toEqual([]);
    expect(other.rolePermissions).toContain('user.create');

    // Assignment tenant A tidak terlihat dari konteks tenant B.
    const leaked = await withTenant(db, otherSchoolId, async (client) => {
      const rows = await client.query('select id from assignments where school_id = $1', [
        schoolId,
      ]);
      return rows.rowCount;
    });
    expect(leaked).toBe(0);
  });

  it('cache 60 detik bertahan sampai invalidate dipanggil', async () => {
    expect(await cached({ schoolId, userId: adminId }, 'user.create')).toBe(true);

    await owner.query('delete from user_roles where user_id = $1', [adminId]);
    // Masih dari cache.
    expect(await cached({ schoolId, userId: adminId }, 'user.create')).toBe(true);

    cached.invalidate(adminId);
    expect(await cached({ schoolId, userId: adminId }, 'user.create')).toBe(false);
  });
});
