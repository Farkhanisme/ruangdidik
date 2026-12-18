import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerPeriodRoutes } from './finance/periods.js';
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
const codeA = `PA${id}`;
const codeB = `PB${id}`;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerFinanceRoutes(app, { pool: db, secret: SECRET, can });
registerPeriodRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolA: string;
let schoolB: string;
let adminA: string;
let adminB: string;
let adminTokenA: string;
let principalTokenA: string;
let adminTokenB: string;
let fundInfaqA: string;
let kasTuA: string;
let periodA: string;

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
  const insertSchool = async (code: string, name: string) =>
    (
      await owner.query(
        'insert into schools (code, name, level) values ($1, $2, $3) returning id',
        [code, name, 'MTs'],
      )
    ).rows[0].id as string;
  schoolA = await insertSchool(codeA, 'Tenant Periode A');
  schoolB = await insertSchool(codeB, 'Tenant Periode B');

  const insertUser = async (school: string, username: string, role: string) => {
    const userId = (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, hash, username],
      )
    ).rows[0].id as string;
    await owner.query('insert into user_roles (school_id, user_id, role) values ($1, $2, $3)', [
      school,
      userId,
      role,
    ]);
    return userId;
  };
  adminA = await insertUser(schoolA, `pa_admin_${id}`, 'school_admin');
  await insertUser(schoolA, `pa_kepsek_${id}`, 'principal');
  adminB = await insertUser(schoolB, `pb_admin_${id}`, 'school_admin');
  adminTokenA = await login(codeA, `pa_admin_${id}`);
  principalTokenA = await login(codeA, `pa_kepsek_${id}`);
  adminTokenB = await login(codeB, `pb_admin_${id}`);

  for (const token of [adminTokenA, adminTokenB]) {
    const setup = await app.inject({
      method: 'POST',
      url: '/v1/finance/setup',
      headers: bearer(token),
    });
    expect(setup.statusCode).toBe(200);
  }
  kasTuA = (
    await owner.query("select id from accounts where school_id = $1 and code = 'KAS_TU'", [schoolA])
  ).rows[0].id as string;
  fundInfaqA = (
    await owner.query("select id from fund_components where school_id = $1 and code = 'INFAQ'", [
      schoolA,
    ])
  ).rows[0].id as string;
  periodA = (
    await owner.query(
      `select id from fiscal_periods
        where school_id = $1 and current_date between period_start and period_end`,
      [schoolA],
    )
  ).rows[0].id as string;
});

afterAll(async () => {
  const ids = [[schoolA, schoolB]];
  const client = await owner.connect();
  await client.query('set session_replication_role = replica');
  for (const table of [
    'loan_installments',
    'internal_loans',
    'custody_transfers',
    'expense_requests',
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
    await client.query(`delete from ${table} where school_id = any($1::uuid[])`, ids);
  }
  await client.query('delete from credential_issuances where school_id = any($1::uuid[])', ids);
  await client.query('delete from credential_sequences where school_id = any($1::uuid[])', ids);
  await client.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await client.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await client.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await client.query('delete from users where school_id = any($1::uuid[])', ids);
  await client.query('delete from schools where id = any($1::uuid[])', ids);
  await client.query('set session_replication_role = origin');
  client.release();
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('tutup buku dan penyesuaian kas', () => {
  it('menolak akses lintas tenant ke periode tenant lain', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/finance/periods/${periodA}/close`,
      headers: bearer(adminTokenB),
      payload: { reason: 'Coba tenant lain' },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('PERIOD_NOT_FOUND');
    expect(adminA).not.toBe(adminB);
  });

  it('menyesuaikan kas lebih, menutup periode, menolak posting, lalu buka kembali', async () => {
    const over = await app.inject({
      method: 'POST',
      url: '/v1/finance/cash-adjustments',
      headers: bearer(adminTokenA),
      payload: {
        cashAccountId: kasTuA,
        fundComponentId: fundInfaqA,
        actualBalance: 1000000,
        reason: 'Kas fisik awal',
      },
    });
    expect(over.statusCode).toBe(200);
    expect(over.json().data).toMatchObject({
      bookBalance: 0,
      actualBalance: 1000000,
      difference: 1000000,
    });

    const zero = await app.inject({
      method: 'POST',
      url: '/v1/finance/cash-adjustments',
      headers: bearer(adminTokenA),
      payload: {
        cashAccountId: kasTuA,
        fundComponentId: fundInfaqA,
        actualBalance: 1000000,
        reason: 'Tidak ada selisih',
      },
    });
    expect(zero.statusCode).toBe(409);
    expect(zero.json().error.code).toBe('NO_VARIANCE');

    const closed = await app.inject({
      method: 'POST',
      url: `/v1/finance/periods/${periodA}/close`,
      headers: bearer(principalTokenA),
      payload: { reason: 'Tutup buku bulanan' },
    });
    expect(closed.statusCode).toBe(200);
    expect(closed.json().data).toMatchObject({ id: periodA, status: 'closed' });

    const closedAgain = await app.inject({
      method: 'POST',
      url: `/v1/finance/periods/${periodA}/close`,
      headers: bearer(principalTokenA),
      payload: { reason: 'Tutup ulang' },
    });
    expect(closedAgain.statusCode).toBe(409);
    expect(closedAgain.json().error.code).toBe('PERIOD_ALREADY_CLOSED');

    const blocked = await app.inject({
      method: 'POST',
      url: '/v1/finance/cash-adjustments',
      headers: bearer(adminTokenA),
      payload: {
        cashAccountId: kasTuA,
        fundComponentId: fundInfaqA,
        actualBalance: 900000,
        reason: 'Kas kurang',
      },
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe('PERIOD_CLOSED');

    const reopened = await app.inject({
      method: 'POST',
      url: `/v1/finance/periods/${periodA}/reopen`,
      headers: bearer(principalTokenA),
      payload: { reason: 'Koreksi kas ditemukan' },
    });
    expect(reopened.statusCode).toBe(200);
    expect(reopened.json().data).toMatchObject({ id: periodA, status: 'open' });

    const shortage = await app.inject({
      method: 'POST',
      url: '/v1/finance/cash-adjustments',
      headers: bearer(adminTokenA),
      payload: {
        cashAccountId: kasTuA,
        fundComponentId: fundInfaqA,
        actualBalance: 900000,
        reason: 'Kas kurang saat hitung ulang',
      },
    });
    expect(shortage.statusCode).toBe(200);
    expect(shortage.json().data).toMatchObject({
      bookBalance: 1000000,
      actualBalance: 900000,
      difference: -100000,
    });

    const balances = await app.inject({
      method: 'GET',
      url: '/v1/finance/cash-balances',
      headers: bearer(adminTokenA),
    });
    expect(balances.statusCode).toBe(200);
    expect(
      balances.json().data.find((row: { id: string; balance: string }) => row.id === kasTuA)
        .balance,
    ).toBe('900000.00');

    const periods = await app.inject({
      method: 'GET',
      url: '/v1/finance/periods',
      headers: bearer(adminTokenA),
    });
    expect(periods.statusCode).toBe(200);
    expect(
      periods.json().data.find((row: { id: string; status: string }) => row.id === periodA).status,
    ).toBe('open');

    const audit = await owner.query<{ action: string }>(
      `select action from audit_logs
        where school_id = $1 and action in
          ('finance.period.closed', 'finance.period.reopened', 'finance.cash.adjusted')
        order by id`,
      [schoolA],
    );
    expect(audit.rows.map((row) => row.action)).toEqual([
      'finance.cash.adjusted',
      'finance.period.closed',
      'finance.period.reopened',
      'finance.cash.adjusted',
    ]);
  });

  it('memposting saldo awal cutover seimbang satu kali', async () => {
    const bank = (
      await owner.query("select id from accounts where school_id = $1 and code = 'BANK_UTAMA'", [
        schoolA,
      ])
    ).rows[0].id as string;
    const pengembangan = (
      await owner.query(
        "select id from fund_components where school_id = $1 and code = 'PENGEMBANGAN'",
        [schoolA],
      )
    ).rows[0].id as string;

    const bad = await app.inject({
      method: 'POST',
      url: '/v1/finance/opening',
      headers: bearer(adminTokenA),
      payload: {
        cutoverDate: new Date().toISOString().slice(0, 10),
        cashBalances: [{ accountId: kasTuA, balance: 1000000 }],
        fundBalances: [{ fundComponentId: fundInfaqA, balance: 900000 }],
      },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('OPENING_NOT_BALANCED');

    const posted = await app.inject({
      method: 'POST',
      url: '/v1/finance/opening',
      headers: bearer(adminTokenA),
      payload: {
        cutoverDate: new Date().toISOString().slice(0, 10),
        cashBalances: [
          { accountId: kasTuA, balance: 1000000 },
          { accountId: bank, balance: 500000 },
        ],
        fundBalances: [
          { fundComponentId: fundInfaqA, balance: 1000000 },
          { fundComponentId: pengembangan, balance: 500000 },
        ],
      },
    });
    expect(posted.statusCode).toBe(201);
    expect(posted.json().data).toMatchObject({
      debitTotal: 1500000,
      creditTotal: 1500000,
    });

    const again = await app.inject({
      method: 'POST',
      url: '/v1/finance/opening',
      headers: bearer(adminTokenA),
      payload: {
        cutoverDate: new Date().toISOString().slice(0, 10),
        cashBalances: [{ accountId: kasTuA, balance: 1 }],
        fundBalances: [{ fundComponentId: fundInfaqA, balance: 1 }],
      },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('OPENING_ALREADY_POSTED');

    const status = await app.inject({
      method: 'GET',
      url: '/v1/finance/opening',
      headers: bearer(adminTokenA),
    });
    expect(status.statusCode).toBe(200);
    expect(status.json().data.posted).toBe(true);
    expect(status.json().data.entry_no).toContain('JE/');

    const journal = await owner.query<{ debit: string; credit: string }>(
      `select sum(l.debit) as debit, sum(l.credit) as credit
         from journal_lines l
         join journal_entries e on e.id = l.entry_id
        where e.school_id = $1 and e.source_type = 'opening' and e.status = 'posted'`,
      [schoolA],
    );
    expect(Number(journal.rows[0]?.debit)).toBe(1500000);
    expect(Number(journal.rows[0]?.credit)).toBe(1500000);

    const otherTenant = await app.inject({
      method: 'GET',
      url: '/v1/finance/opening',
      headers: bearer(adminTokenB),
    });
    expect(otherTenant.statusCode).toBe(200);
    expect(otherTenant.json().data.posted).toBe(false);
  });

  it('menolak akun non-kas sebagai penyesuaian kas', async () => {
    const bank = (
      await owner.query("select id from accounts where school_id = $1 and code = 'BANK_UTAMA'", [
        schoolA,
      ])
    ).rows[0].id as string;
    const revenue = (
      await owner.query(
        "select id from accounts where school_id = $1 and code = 'PENDAPATAN_DANA'",
        [schoolA],
      )
    ).rows[0].id as string;
    const res = await app.inject({
      method: 'POST',
      url: '/v1/finance/cash-adjustments',
      headers: bearer(adminTokenA),
      payload: {
        cashAccountId: revenue,
        fundComponentId: fundInfaqA,
        actualBalance: 1,
        reason: 'Bukan kas',
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('NOT_CASH_ACCOUNT');
    expect(bank).toBeTruthy();
  });
});
