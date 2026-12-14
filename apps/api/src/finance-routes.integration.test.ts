import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerFinanceRoutes } from './finance/routes.js';
import { createCan } from './rbac/can.js';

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
const code = `FN${id}`;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerFinanceRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let adminToken: string;
let teacherToken: string;

const login = async (username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school: code, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Finance API', 'MTs') returning id",
      [code],
    )
  ).rows[0].id as string;
  const insert = async (username: string, role: string) => {
    const userId = (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [schoolId, username, hash, username],
      )
    ).rows[0].id as string;
    await owner.query('insert into user_roles (school_id, user_id, role) values ($1, $2, $3)', [
      schoolId,
      userId,
      role,
    ]);
    return userId;
  };
  await insert(`fin_admin_${id}`, 'school_admin');
  await insert(`fin_guru_${id}`, 'teacher_staff');
  adminToken = await login(`fin_admin_${id}`);
  teacherToken = await login(`fin_guru_${id}`);
});

afterAll(async () => {
  const ids = [[schoolId]];
  for (const table of [
    'loan_installments',
    'internal_loans',
    'expense_requests',
    'custody_transfers',
    'student_credits',
    'payment_allocations',
    'payments',
    'invoices',
    'invoice_schedules',
    'journal_lines',
    'journal_entries',
    'finance_settings',
    'accounts',
    'fund_components',
    'fiscal_periods',
    'document_sequences',
    'idempotency_keys',
  ]) {
    await owner.query(`delete from ${table} where school_id = any($1::uuid[])`, ids);
  }
  await owner.query('delete from credential_issuances where school_id = any($1::uuid[])', ids);
  await owner.query('delete from credential_sequences where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('onboarding keuangan', () => {
  it('menolak guru dan membuat akun/komponen idempoten', async () => {
    const forbidden = await app.inject({
      method: 'POST',
      url: '/v1/finance/setup',
      headers: bearer(teacherToken),
    });
    expect(forbidden.statusCode).toBe(403);

    const first = await app.inject({
      method: 'POST',
      url: '/v1/finance/setup',
      headers: bearer(adminToken),
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toMatchObject({ accounts: 9, funds: 4, settingsCreated: true });

    const second = await app.inject({
      method: 'POST',
      url: '/v1/finance/setup',
      headers: bearer(adminToken),
    });
    expect(second.json().data).toMatchObject({ accounts: 9, funds: 4, settingsCreated: false });
  });

  it('mengembalikan bagan akun dan komponen dana standar', async () => {
    const accounts = await app.inject({
      method: 'GET',
      url: '/v1/finance/accounts',
      headers: bearer(adminToken),
    });
    expect(accounts.statusCode).toBe(200);
    const rows = accounts.json().data as {
      code: string;
      is_cash: boolean;
      custodian_user_id: string | null;
    }[];
    expect(rows.map((row) => row.code)).toEqual(
      expect.arrayContaining(['KAS_TU', 'BANK_UTAMA', 'PENDAPATAN_DANA', 'LIAB_KREDIT_SISWA']),
    );
    expect(rows.filter((row) => row.is_cash).every((row) => row.custodian_user_id)).toBe(true);

    const funds = await app.inject({
      method: 'GET',
      url: '/v1/finance/funds',
      headers: bearer(adminToken),
    });
    expect(funds.json().data.map((row: { code: string }) => row.code)).toEqual([
      'DIKTAT',
      'INFAQ',
      'KESISWAAN',
      'PENGEMBANGAN',
    ]);
  });

  it('memvalidasi akun: kas wajib kustodian dan kode unik', async () => {
    const noCustodian = await app.inject({
      method: 'POST',
      url: '/v1/finance/accounts',
      headers: bearer(adminToken),
      payload: {
        code: 'KAS_BARU',
        name: 'Kas Baru',
        type: 'asset',
        normalBalance: 'debit',
        isCash: true,
      },
    });
    expect(noCustodian.statusCode).toBe(400);

    const duplicate = await app.inject({
      method: 'POST',
      url: '/v1/finance/accounts',
      headers: bearer(adminToken),
      payload: { code: 'KAS_TU', name: 'Duplikat', type: 'asset', normalBalance: 'debit' },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe('DUPLICATE');
  });

  it('menolak hapus akun sistem dan komponen yang dipakai', async () => {
    const accounts = await app.inject({
      method: 'GET',
      url: '/v1/finance/accounts',
      headers: bearer(adminToken),
    });
    const kas = (accounts.json().data as { id: string; code: string }[]).find(
      (row) => row.code === 'KAS_TU',
    )!;
    const system = await app.inject({
      method: 'DELETE',
      url: `/v1/finance/accounts/${kas.id}`,
      headers: bearer(adminToken),
    });
    expect(system.statusCode).toBe(409);
    expect(system.json().error.code).toBe('SYSTEM_ACCOUNT');

    const created = await app.inject({
      method: 'POST',
      url: '/v1/finance/funds',
      headers: bearer(adminToken),
      payload: { code: 'LAIN', name: 'Dana Lain', kind: 'other_income' },
    });
    expect(created.statusCode).toBe(201);
    const removed = await app.inject({
      method: 'DELETE',
      url: `/v1/finance/funds/${created.json().data.id}`,
      headers: bearer(adminToken),
    });
    expect(removed.statusCode).toBe(200);
  });

  it('memperbarui ambang persetujuan dan membuat periode', async () => {
    const settings = await app.inject({
      method: 'PATCH',
      url: '/v1/finance/settings',
      headers: bearer(adminToken),
      payload: { principalApprovalThreshold: 2500000 },
    });
    expect(settings.statusCode).toBe(200);

    const read = await app.inject({
      method: 'GET',
      url: '/v1/finance/settings',
      headers: bearer(adminToken),
    });
    expect(Number(read.json().data.principal_approval_threshold)).toBe(2500000);

    const overlap = await app.inject({
      method: 'POST',
      url: '/v1/finance/periods',
      headers: bearer(adminToken),
      payload: { periodStart: '2027-01-01', periodEnd: '2027-01-31' },
    });
    expect(overlap.statusCode).toBe(201);

    const duplicate = await app.inject({
      method: 'POST',
      url: '/v1/finance/periods',
      headers: bearer(adminToken),
      payload: { periodStart: '2027-01-15', periodEnd: '2027-02-15' },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe('PERIOD_OVERLAP');
  });
});
