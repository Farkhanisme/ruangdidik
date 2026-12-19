import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl, withTenant } from './db.js';
import { registerPlatformRbacRoutes } from './rbac/platform-routes.js';
import { createCan } from './rbac/can.js';
import { registerRbacRoutes } from './rbac/routes.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // CI menyuntik env langsung.
}

const ownerUrl = process.env.DATABASE_URL;
const appPassword = process.env.APP_RW_PASSWORD;
const redisUrl = process.env.REDIS_URL;
if (!ownerUrl || !appPassword || !redisUrl) throw new Error('env belum lengkap');

const SECRET = 'rahasia-uji-hybrid-yang-cukup-32';
const PASSWORD = 'kata-sandi-hybrid-123';
const ACCESS = 'akses-uji-hybrid';
const access = async (token: string) => token === ACCESS;

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
const can = createCan({ pool: db, ttlSeconds: 60 });

const app = buildApp({ db, redis });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  platform: { access },
  limits: { login: 1000, loginIp: 1000, refresh: 1000 },
});
registerRbacRoutes(app, { pool: db, secret: SECRET, can });
registerPlatformRbacRoutes(app, { pool: db, secret: SECRET, access, can });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const codeA = `H${id}`;
const codeB = `I${id}`;
const platformUsername = `platform_hyb_${id}`;
const tenantSubRoleCodes: string[] = [];
const tenantSubRoleIds: string[] = [];
const globalSubRoleCodes: string[] = [];

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const platformHeaders = (token: string) => ({
  ...bearer(token),
  'cf-access-jwt-assertion': ACCESS,
});

let schoolA: string;
let schoolB: string;
let platformUserId: string;
let adminA: string;
let teacherA: string;
let adminB: string;
let adminAToken: string;
let teacherAToken: string;
let adminBToken: string;
let platformToken: string;

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

const createTenantSubRole = async (
  token: string,
  input: { code: string; name?: string; applies_to?: string; permissions?: string[] },
) =>
  app.inject({
    method: 'POST',
    url: '/v1/sub-roles',
    headers: bearer(token),
    payload: {
      name: 'Sub-role Uji',
      applies_to: 'teacher_staff',
      permissions: [],
      ...input,
    },
  });

const trackTenant = (res: { json: () => { data?: { id?: string; code?: string } } }) => {
  const data = res.json().data;
  if (data?.id) tenantSubRoleIds.push(data.id);
  if (data?.code) tenantSubRoleCodes.push(data.code);
};

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolA = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Hybrid A', 'MTs') returning id",
      [codeA],
    )
  ).rows[0].id;
  schoolB = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Hybrid B', 'MTs') returning id",
      [codeB],
    )
  ).rows[0].id;

  platformUserId = (
    await owner.query(
      'insert into users (school_id, username, password_hash, full_name, must_change_password) values (null, $1, $2, $3, false) returning id',
      [platformUsername, hash, 'Platform Hybrid'],
    )
  ).rows[0].id;

  const insert = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, hash, username],
      )
    ).rows[0].id as string;

  adminA = await insert(schoolA, `hyb_admin_a_${id}`);
  teacherA = await insert(schoolA, `hyb_guru_a_${id}`);
  adminB = await insert(schoolB, `hyb_admin_b_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'teacher_staff'), ($4, $5, 'school_admin')",
    [schoolA, adminA, teacherA, schoolB, adminB],
  );

  adminAToken = await login(codeA, `hyb_admin_a_${id}`);
  teacherAToken = await login(codeA, `hyb_guru_a_${id}`);
  adminBToken = await login(codeB, `hyb_admin_b_${id}`);
  platformToken = (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/platform/login',
      headers: { 'cf-access-jwt-assertion': ACCESS },
      payload: { username: platformUsername, password: PASSWORD },
    })
  ).json().data.accessToken as string;
});

afterAll(async () => {
  const schools = [[schoolA, schoolB]];
  await owner.query('delete from user_sub_roles where school_id = any($1::uuid[])', schools);
  await owner.query('delete from assignments where school_id = any($1::uuid[])', schools);
  if (tenantSubRoleIds.length > 0) {
    await owner.query('delete from sub_roles where id = any($1::uuid[])', [tenantSubRoleIds]);
  }
  if (tenantSubRoleCodes.length > 0) {
    await owner.query(
      'delete from sub_roles where school_id = any($1::uuid[]) and code = any($2::text[])',
      [schools[0], tenantSubRoleCodes],
    );
  }
  if (globalSubRoleCodes.length > 0) {
    await owner.query('delete from sub_roles where school_id is null and code = any($1::text[])', [
      globalSubRoleCodes,
    ]);
  }
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', schools);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', schools);
  await owner.query(
    'delete from audit_logs where school_id = any($1::uuid[]) or actor_user_id = $2',
    [schools[0], platformUserId],
  );
  await owner.query('delete from users where school_id = any($1::uuid[])', schools);
  await owner.query('delete from users where id = $1', [platformUserId]);
  await owner.query('delete from schools where id = any($1::uuid[])', schools);
  await redis.del(
    'login-ip:127.0.0.1',
    `login:127.0.0.1:${codeA}:hyb_admin_a_${id}`,
    `login:127.0.0.1:${codeA}:hyb_guru_a_${id}`,
    `login:127.0.0.1:${codeB}:hyb_admin_b_${id}`,
    `platform-login:127.0.0.1:${platformUsername}`,
  );
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('sub-role hybrid tenant', () => {
  it('membuat sub-role sekolah dan mengisolasi tenant lain', async () => {
    const created = await createTenantSubRole(adminAToken, {
      code: `kustom_${id}`,
      name: 'Guru Kustom A',
      permissions: ['academic.manage'],
    });
    expect(created.statusCode).toBe(201);
    trackTenant(created);
    const createdData = created.json().data;
    expect(createdData).toMatchObject({
      code: `kustom_${id}`,
      name: 'Guru Kustom A',
      applies_to: 'teacher_staff',
      scope: 'school',
      permissions: ['academic.manage'],
    });

    const seenByA = await app.inject({
      method: 'GET',
      url: '/v1/sub-roles',
      headers: bearer(adminAToken),
    });
    expect(seenByA.json().data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: createdData.id, scope: 'school' }),
        expect.objectContaining({ scope: 'global' }),
      ]),
    );

    const seenByB = await app.inject({
      method: 'GET',
      url: '/v1/sub-roles',
      headers: bearer(adminBToken),
    });
    expect((seenByB.json().data as { id: string }[]).some((row) => row.id === createdData.id)).toBe(
      false,
    );

    const foreignPatch = await app.inject({
      method: 'PATCH',
      url: `/v1/sub-roles/${createdData.id}`,
      headers: bearer(adminBToken),
      payload: { name: 'Diretas' },
    });
    expect(foreignPatch.statusCode).toBe(404);

    const hidden = await withTenant(db, schoolB, (client) =>
      client.query('select id from sub_roles where id = $1', [createdData.id]),
    );
    expect(hidden.rowCount).toBe(0);

    const duplicate = await createTenantSubRole(adminAToken, { code: `kustom_${id}` });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe('SUB_ROLE_CODE_TAKEN');

    const sameCodeOtherTenant = await createTenantSubRole(adminBToken, {
      code: `kustom_${id}`,
      name: 'Guru Kustom B',
    });
    expect(sameCodeOtherTenant.statusCode).toBe(201);
    trackTenant(sameCodeOtherTenant);

    const globalConflict = await createTenantSubRole(adminAToken, { code: 'bendahara' });
    expect(globalConflict.statusCode).toBe(409);
    expect(globalConflict.json().error.code).toBe('SUB_ROLE_CODE_TAKEN');

    const invalidPermission = await createTenantSubRole(adminAToken, {
      code: `invalid_${id}`,
      permissions: ['tidak.ada'],
    });
    expect(invalidPermission.statusCode).toBe(400);
    expect(invalidPermission.json().error.code).toBe('PERMISSION_UNKNOWN');
  });

  it('menolak tenant mengubah sub-role global', async () => {
    const list = await app.inject({
      method: 'GET',
      url: '/v1/sub-roles',
      headers: bearer(adminAToken),
    });
    const global = (list.json().data as { id: string; scope: string }[]).find(
      (row) => row.scope === 'global',
    )!;
    expect(global).toBeDefined();

    const patch = await app.inject({
      method: 'PATCH',
      url: `/v1/sub-roles/${global.id}`,
      headers: bearer(adminAToken),
      payload: { name: 'Diubah tenant' },
    });
    expect(patch.statusCode).toBe(403);
    expect(patch.json().error.code).toBe('SUB_ROLE_GLOBAL_READONLY');

    const remove = await app.inject({
      method: 'DELETE',
      url: `/v1/sub-roles/${global.id}`,
      headers: bearer(adminAToken),
    });
    expect(remove.statusCode).toBe(403);
    expect(remove.json().error.code).toBe('SUB_ROLE_GLOBAL_READONLY');

    const direct = await withTenant(db, schoolA, (client) =>
      client.query("update sub_roles set name = 'x' where id = $1", [global.id]),
    );
    expect(direct.rowCount).toBe(0);
  });

  it('meng-assign sub-role, invalidasi cache saat izin berubah, dan menolak hapus saat dipakai', async () => {
    const created = await createTenantSubRole(adminAToken, { code: `cache_${id}` });
    expect(created.statusCode).toBe(201);
    trackTenant(created);
    const subRole = created.json().data as { id: string; code: string };

    const wrongRole = await app.inject({
      method: 'POST',
      url: `/v1/users/${adminA}/sub-roles`,
      headers: bearer(adminAToken),
      payload: { subRoleId: subRole.id },
    });
    expect(wrongRole.statusCode).toBe(400);
    expect(wrongRole.json().error.code).toBe('SUB_ROLE_UNKNOWN');

    const added = await app.inject({
      method: 'POST',
      url: `/v1/users/${teacherA}/sub-roles`,
      headers: bearer(adminAToken),
      payload: { subRoleId: subRole.id },
    });
    expect(added.statusCode).toBe(201);
    expect(added.json().data).toMatchObject({ subRoleId: subRole.id, created: true });

    expect(await can({ schoolId: schoolA, userId: teacherA }, 'academic.manage')).toBe(false);

    const patched = await app.inject({
      method: 'PATCH',
      url: `/v1/sub-roles/${subRole.id}`,
      headers: bearer(adminAToken),
      payload: { name: 'Cache Diperbarui', permissions: ['academic.manage'] },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().data.permissions).toEqual(['academic.manage']);
    expect(await can({ schoolId: schoolA, userId: teacherA }, 'academic.manage')).toBe(true);

    const inUse = await app.inject({
      method: 'DELETE',
      url: `/v1/sub-roles/${subRole.id}`,
      headers: bearer(adminAToken),
    });
    expect(inUse.statusCode).toBe(409);
    expect(inUse.json().error.code).toBe('SUB_ROLE_IN_USE');

    const removed = await app.inject({
      method: 'DELETE',
      url: `/v1/users/${teacherA}/sub-roles/${subRole.id}`,
      headers: bearer(adminAToken),
    });
    expect(removed.statusCode).toBe(200);
    expect(await can({ schoolId: schoolA, userId: teacherA }, 'academic.manage')).toBe(false);

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/v1/sub-roles/${subRole.id}`,
      headers: bearer(adminAToken),
    });
    expect(deleted.statusCode).toBe(200);
  });
});

describe('sub-role global platform', () => {
  it('platform CRUD global, tenant melihat read-only, dan assignment lintas tenant menghalangi hapus', async () => {
    const code = `global_${id}`;
    const created = await app.inject({
      method: 'POST',
      url: '/v1/platform/sub-roles',
      headers: platformHeaders(platformToken),
      payload: {
        code,
        name: 'Global Uji',
        applies_to: 'teacher_staff',
        permissions: ['academic.manage'],
      },
    });
    expect(created.statusCode).toBe(201);
    globalSubRoleCodes.push(code);
    const global = created.json().data as { id: string; scope: string; permissions: string[] };
    expect(global).toMatchObject({ code, scope: 'global', permissions: ['academic.manage'] });

    const tenantList = await app.inject({
      method: 'GET',
      url: '/v1/sub-roles',
      headers: bearer(adminAToken),
    });
    expect(tenantList.json().data).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: global.id, scope: 'global' })]),
    );

    const tenantPatch = await app.inject({
      method: 'PATCH',
      url: `/v1/sub-roles/${global.id}`,
      headers: bearer(adminAToken),
      payload: { name: 'Ditolak' },
    });
    expect(tenantPatch.statusCode).toBe(403);

    const tenantCreateSame = await createTenantSubRole(adminAToken, { code });
    expect(tenantCreateSame.statusCode).toBe(409);

    const platformList = await app.inject({
      method: 'GET',
      url: '/v1/platform/sub-roles',
      headers: platformHeaders(platformToken),
    });
    expect(platformList.json().data).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: global.id, scope: 'global' })]),
    );
    expect(
      (platformList.json().data as { id: string }[]).some((row) =>
        tenantSubRoleIds.includes(row.id),
      ),
    ).toBe(false);

    const platformPatch = await app.inject({
      method: 'PATCH',
      url: `/v1/platform/sub-roles/${global.id}`,
      headers: platformHeaders(platformToken),
      payload: { name: 'Global Diperbarui', permissions: [] },
    });
    expect(platformPatch.statusCode).toBe(200);
    expect(platformPatch.json().data).toMatchObject({ name: 'Global Diperbarui', permissions: [] });

    const assign = await app.inject({
      method: 'POST',
      url: `/v1/users/${teacherA}/sub-roles`,
      headers: bearer(adminAToken),
      payload: { subRoleId: global.id },
    });
    expect(assign.statusCode).toBe(201);

    const blocked = await app.inject({
      method: 'DELETE',
      url: `/v1/platform/sub-roles/${global.id}`,
      headers: platformHeaders(platformToken),
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe('SUB_ROLE_IN_USE');

    await app.inject({
      method: 'DELETE',
      url: `/v1/users/${teacherA}/sub-roles/${global.id}`,
      headers: bearer(adminAToken),
    });
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/v1/platform/sub-roles/${global.id}`,
      headers: platformHeaders(platformToken),
    });
    expect(deleted.statusCode).toBe(200);
    globalSubRoleCodes.splice(globalSubRoleCodes.indexOf(code), 1);
  });

  it('menyediakan matriks peran dan katalog izin untuk halaman RBAC', async () => {
    const tenantRoles = await app.inject({
      method: 'GET',
      url: '/v1/roles',
      headers: bearer(teacherAToken),
    });
    expect(tenantRoles.statusCode).toBe(200);
    expect(tenantRoles.json().data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'school_admin', permissions: expect.any(Array) }),
      ]),
    );

    const platformRoles = await app.inject({
      method: 'GET',
      url: '/v1/platform/roles',
      headers: platformHeaders(platformToken),
    });
    expect(platformRoles.statusCode).toBe(200);
    expect(platformRoles.json().data.length).toBeGreaterThan(0);

    const platformPermissions = await app.inject({
      method: 'GET',
      url: '/v1/platform/permissions',
      headers: platformHeaders(platformToken),
    });
    expect(platformPermissions.statusCode).toBe(200);
    expect(platformPermissions.json().data).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'role.manage' })]),
    );
  });
});
