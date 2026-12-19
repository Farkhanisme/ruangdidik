import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerUserRoutes } from './identity/routes.js';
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

const SECRET = 'rahasia-uji-yang-cukup-panjang-32';
const PASSWORD = 'kata-sandi-uji-123';

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const code = `K${id}`;
const otherCode = `L${id}`;
const PERMISSION = `finance.expense.${id}`;
const SUB_ROLE = `bendahara_${id}`;
let subRoleId: string;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 60 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerUserRoutes(app, { pool: db, secret: SECRET, can });
registerRbacRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let otherSchoolId: string;
let adminId: string;
let teacherId: string;
let outsiderId: string;
let adminToken: string;
let teacherToken: string;

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level, username_prefix) values ($1, 'Tenant RBAC API', 'MTs', 'rbk') returning id",
      [code],
    )
  ).rows[0].id;
  otherSchoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant RBAC API Lain', 'MTs') returning id",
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

  adminId = await insert(schoolId, `api_admin_${id}`);
  teacherId = await insert(schoolId, `api_guru_${id}`);
  outsiderId = await insert(otherSchoolId, `api_lain_${id}`);

  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'teacher_staff'), ($4, $5, 'school_admin')",
    [schoolId, adminId, teacherId, otherSchoolId, outsiderId],
  );
  await owner.query(
    "insert into sub_roles (code, name, applies_to) values ($1, 'Bendahara', 'teacher_staff') on conflict do nothing",
    [SUB_ROLE],
  );
  subRoleId = (
    await owner.query('select id from sub_roles where code = $1 and school_id is null', [SUB_ROLE])
  ).rows[0].id;
  await owner.query(
    "insert into permissions (code, module) values ($1, 'finance') on conflict do nothing",
    [PERMISSION],
  );
  await owner.query(
    'insert into sub_role_permissions (sub_role_id, permission_code) values ($1, $2) on conflict do nothing',
    [subRoleId, PERMISSION],
  );

  adminToken = await login(code, `api_admin_${id}`);
  teacherToken = await login(code, `api_guru_${id}`);
});

afterAll(async () => {
  const ids = [[schoolId, otherSchoolId]];
  can.invalidate(teacherId);
  await owner.query('delete from assignments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from assignments where permission_code = $1', [PERMISSION]);
  await owner.query('delete from user_sub_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from fund_components where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await owner.query('delete from sub_role_permissions where permission_code = $1', [PERMISSION]);
  await owner.query('delete from sub_roles where code = $1 and school_id is null', [SUB_ROLE]);
  await owner.query('delete from permissions where code = $1', [PERMISSION]);

  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('katalog permission', () => {
  it('mengembalikan katalog untuk pengguna terautentikasi', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/permissions',
      headers: bearer(teacherToken),
    });

    expect(res.statusCode).toBe(200);
    const codes = (res.json().data as { code: string }[]).map((row) => row.code);
    expect(codes).toContain('user.read');
    expect(codes).toContain('role.manage');
  });
});

describe('katalog sub-role', () => {
  it('mengembalikan katalog yang berlaku untuk peran', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/sub-roles',
      headers: bearer(teacherToken),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: SUB_ROLE,
          name: 'Bendahara',
          applies_to: 'teacher_staff',
          scope: 'global',
          permissions: [PERMISSION],
        }),
      ]),
    );
  });
});

describe('sub-role', () => {
  it('menambah dan menghapus sub-role, serta invalidasi cache izin', async () => {
    // Panaskan cache: sebelum sub-role, guru tidak punya permission keuangan.
    expect(await can({ schoolId, userId: teacherId }, PERMISSION)).toBe(false);

    const added = await app.inject({
      method: 'POST',
      url: `/v1/users/${teacherId}/sub-roles`,
      headers: bearer(adminToken),
      payload: { code: SUB_ROLE },
    });
    expect(added.statusCode).toBe(201);
    expect(added.json().data).toMatchObject({ subRole: SUB_ROLE, created: true });

    // Cache diinvalidasi, izin langsung berlaku pada request berikutnya.
    expect(await can({ schoolId, userId: teacherId }, PERMISSION)).toBe(true);

    const duplicate = await app.inject({
      method: 'POST',
      url: `/v1/users/${teacherId}/sub-roles`,
      headers: bearer(adminToken),
      payload: { code: SUB_ROLE },
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json().data.created).toBe(false);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/v1/users/${teacherId}/sub-roles/${SUB_ROLE}`,
      headers: bearer(adminToken),
    });
    expect(removed.statusCode).toBe(200);
    expect(await can({ schoolId, userId: teacherId }, PERMISSION)).toBe(false);

    const again = await app.inject({
      method: 'DELETE',
      url: `/v1/users/${teacherId}/sub-roles/${SUB_ROLE}`,
      headers: bearer(adminToken),
    });
    expect(again.statusCode).toBe(404);
  });

  it('menolak sub-role yang tidak berlaku dan pengguna tanpa izin', async () => {
    const wrongRole = await app.inject({
      method: 'POST',
      url: `/v1/users/${adminId}/sub-roles`,
      headers: bearer(adminToken),
      payload: { code: SUB_ROLE },
    });
    expect(wrongRole.statusCode).toBe(400);
    expect(wrongRole.json().error.code).toBe('SUB_ROLE_UNKNOWN');

    const forbidden = await app.inject({
      method: 'POST',
      url: `/v1/users/${teacherId}/sub-roles`,
      headers: bearer(teacherToken),
      payload: { code: SUB_ROLE },
    });
    expect(forbidden.statusCode).toBe(403);

    const foreign = await app.inject({
      method: 'POST',
      url: `/v1/users/${outsiderId}/sub-roles`,
      headers: bearer(adminToken),
      payload: { code: SUB_ROLE },
    });
    expect(foreign.statusCode).toBe(404);
  });
});

describe('assignment', () => {
  it('memberi izin pada resource tertentu dan menghapusnya', async () => {
    const resourceId = (
      await owner.query(
        "insert into fund_components (school_id, code, name, kind) values ($1, $2, 'Dana Assignment', 'other_income') returning id",
        [schoolId, `AS${id}`],
      )
    ).rows[0].id as string;
    const created = await app.inject({
      method: 'POST',
      url: '/v1/assignments',
      headers: bearer(adminToken),
      payload: {
        userId: teacherId,
        permission: PERMISSION,
        effect: 'grant',
        resourceType: 'fund_component',
        resourceId,
      },
    });

    expect(created.statusCode).toBe(201);
    const assignmentId = created.json().data.id;

    expect(
      await can({ schoolId, userId: teacherId }, PERMISSION, {
        type: 'fund_component',
        id: resourceId,
      }),
    ).toBe(true);
    expect(await can({ schoolId, userId: teacherId }, PERMISSION)).toBe(false);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/v1/assignments/${assignmentId}`,
      headers: bearer(adminToken),
    });
    expect(removed.statusCode).toBe(200);
    expect(
      await can({ schoolId, userId: teacherId }, PERMISSION, {
        type: 'fund_component',
        id: resourceId,
      }),
    ).toBe(false);
  });

  it('deny menang atas grant role', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/assignments',
      headers: bearer(adminToken),
      payload: {
        userId: adminId,
        permission: 'user.create',
        effect: 'deny',
        resourceType: 'school',
      },
    });
    expect(created.statusCode).toBe(201);
    expect(await can({ schoolId, userId: adminId }, 'user.create')).toBe(false);

    const blocked = await app.inject({
      method: 'POST',
      url: '/v1/users',
      headers: bearer(adminToken),
      payload: { fullName: 'Ditolak', role: 'student' },
    });
    expect(blocked.statusCode).toBe(403);

    await app.inject({
      method: 'DELETE',
      url: `/v1/assignments/${created.json().data.id}`,
      headers: bearer(adminToken),
    });
    expect(await can({ schoolId, userId: adminId }, 'user.create')).toBe(true);
  });

  it('menolak resource yang tidak valid dan permission asing', async () => {
    const schoolWithId = await app.inject({
      method: 'POST',
      url: '/v1/assignments',
      headers: bearer(adminToken),
      payload: {
        userId: teacherId,
        permission: PERMISSION,
        resourceType: 'school',
        resourceId: randomUUID(),
      },
    });
    expect(schoolWithId.statusCode).toBe(400);

    const unknownPermission = await app.inject({
      method: 'POST',
      url: '/v1/assignments',
      headers: bearer(adminToken),
      payload: { userId: teacherId, permission: 'tidak.ada', resourceType: 'school' },
    });
    expect(unknownPermission.statusCode).toBe(400);
    expect(unknownPermission.json().error.code).toBe('PERMISSION_UNKNOWN');

    const badWindow = await app.inject({
      method: 'POST',
      url: '/v1/assignments',
      headers: bearer(adminToken),
      payload: {
        userId: teacherId,
        permission: PERMISSION,
        resourceType: 'school',
        validFrom: '2026-01-02T00:00:00.000Z',
        validTo: '2026-01-01T00:00:00.000Z',
      },
    });
    expect(badWindow.statusCode).toBe(400);
    expect(badWindow.json().error.code).toBe('VALIDATION_ERROR');

    const foreignFund = (
      await owner.query(
        "insert into fund_components (school_id, code, name, kind) values ($1, $2, 'Dana Tenant Lain', 'other_income') returning id",
        [otherSchoolId, `AF${id}`],
      )
    ).rows[0].id as string;
    const foreignResource = await app.inject({
      method: 'POST',
      url: '/v1/assignments',
      headers: bearer(adminToken),
      payload: {
        userId: teacherId,
        permission: PERMISSION,
        resourceType: 'fund_component',
        resourceId: foreignFund,
      },
    });
    expect(foreignResource.statusCode).toBe(400);
    expect(foreignResource.json().error.code).toBe('RESOURCE_NOT_FOUND');
  });
});

describe('GET /v1/users/:id/permissions', () => {
  it('merangkum role, sub-role, dan assignment efektif', async () => {
    await app.inject({
      method: 'POST',
      url: `/v1/users/${teacherId}/sub-roles`,
      headers: bearer(adminToken),
      payload: { code: SUB_ROLE },
    });

    const res = await app.inject({
      method: 'GET',
      url: `/v1/users/${teacherId}/permissions`,
      headers: bearer(adminToken),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({
      userId: teacherId,
      role: 'teacher_staff',
      subRoles: [SUB_ROLE],
    });
    expect(res.json().data.subRolePermissions).toContain(PERMISSION);
    expect(res.json().data.rolePermissions).not.toContain('user.create');

    await app.inject({
      method: 'DELETE',
      url: `/v1/users/${teacherId}/sub-roles/${SUB_ROLE}`,
      headers: bearer(adminToken),
    });
  });
});
