import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerCustodyRoutes } from './finance/custody.js';
import { registerLoanRoutes } from './finance/loans.js';
import { registerReportRoutes } from './finance/reports.js';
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
const TODAY = new Date().toISOString().slice(0, 10);
const DUE = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const code = `TR${id}`;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerFinanceRoutes(app, { pool: db, secret: SECRET, can });
registerReportRoutes(app, { pool: db, secret: SECRET, can });
registerCustodyRoutes(app, { pool: db, secret: SECRET, can });
registerLoanRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let adminId: string;
let adminToken: string;
let principalToken: string;
let petugasId: string;
let infaqId: string;
let pengembanganId: string;
let kasTuId: string;
let kasPetugasId: string;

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
      "insert into schools (code, name, level) values ($1, 'Tenant Treasury API', 'MTs') returning id",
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
  adminId = await insert(`tr_admin_${id}`, 'school_admin');
  await insert(`tr_principal_${id}`, 'principal');
  petugasId = await insert(`tr_petugas_${id}`, 'teacher_staff');
  adminToken = await login(`tr_admin_${id}`);
  principalToken = await login(`tr_principal_${id}`);

  const setup = await app.inject({
    method: 'POST',
    url: '/v1/finance/setup',
    headers: bearer(adminToken),
  });
  expect(setup.statusCode).toBe(200);

  const funds = await owner.query<{ id: string; code: string }>(
    'select id, code from fund_components where school_id = $1',
    [schoolId],
  );
  infaqId = funds.rows.find((row) => row.code === 'INFAQ')!.id;
  pengembanganId = funds.rows.find((row) => row.code === 'PENGEMBANGAN')!.id;
  kasTuId = (
    await owner.query("select id from accounts where school_id = $1 and code = 'KAS_TU'", [
      schoolId,
    ])
  ).rows[0].id;

  const cashAccount = await app.inject({
    method: 'POST',
    url: '/v1/finance/accounts',
    headers: bearer(adminToken),
    payload: {
      code: 'KAS_PETUGAS',
      name: 'Kas Petugas',
      type: 'asset',
      normalBalance: 'debit',
      isCash: true,
      custodianUserId: petugasId,
    },
  });
  expect(cashAccount.statusCode).toBe(201);
  kasPetugasId = cashAccount.json().data.id;

  // Saldo awal: Dr KAS_TU 10jt / Cr EKUITAS_DANA (INFAQ) 10jt.
  const entryId = randomUUID();
  await owner.query(
    `insert into journal_entries
       (id, school_id, entry_no, entry_date, description, source_type, created_by)
     values ($1, $2, $3, $4, 'Saldo awal', 'opening', $5)`,
    [entryId, schoolId, `OPEN-${id}`, TODAY, adminId],
  );
  await owner.query(
    `insert into journal_lines
       (school_id, entry_id, line_no, account_id, fund_component_id, debit, credit)
     values ($1, $2, 1, $3, null, 10000000, 0),
            ($1, $2, 2, (select id from accounts where school_id = $1 and code = 'EKUITAS_DANA'), $4, 0, 10000000)`,
    [schoolId, entryId, kasTuId, infaqId],
  );
  await owner.query(
    "update journal_entries set status = 'posted', posted_by = $2, posted_at = now() where id = $1",
    [entryId, adminId],
  );
});

afterAll(async () => {
  const ids = [[schoolId]];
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

describe('serah-terima kas', () => {
  it('memindahkan kas ke kustodian dan menghitung saldo per kustodian', async () => {
    const transfer = await app.inject({
      method: 'POST',
      url: '/v1/finance/custody-transfers',
      headers: bearer(adminToken),
      payload: {
        fundComponentId: infaqId,
        fromCashAccountId: kasTuId,
        toCashAccountId: kasPetugasId,
        amount: 3000000,
        transferredAt: `${TODAY}T09:00:00+07:00`,
        receivedByUserId: petugasId,
      },
    });
    expect(transfer.statusCode).toBe(201);

    const balances = await app.inject({
      method: 'GET',
      url: '/v1/finance/custody-balances',
      headers: bearer(adminToken),
    });
    const rows = balances.json().data as {
      fundCode: string;
      custodianUserId: string;
      balance: number;
    }[];
    expect(
      rows.find((row) => row.fundCode === 'INFAQ' && row.custodianUserId === adminId)?.balance,
    ).toBe(7000000);
    expect(
      rows.find((row) => row.fundCode === 'INFAQ' && row.custodianUserId === petugasId)?.balance,
    ).toBe(3000000);

    const tooMuch = await app.inject({
      method: 'POST',
      url: '/v1/finance/custody-transfers',
      headers: bearer(adminToken),
      payload: {
        fundComponentId: infaqId,
        fromCashAccountId: kasTuId,
        toCashAccountId: kasPetugasId,
        amount: 8000000,
        transferredAt: `${TODAY}T09:00:00+07:00`,
        receivedByUserId: petugasId,
      },
    });
    expect(tooMuch.statusCode).toBe(409);
    expect(tooMuch.json().error.code).toBe('INSUFFICIENT_CASH');
  });
});

describe('pinjaman antar-dana', () => {
  let loanId: string;

  it('mengajukan, approve principal, dan mencairkan jurnal', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/finance/loans',
      headers: bearer(adminToken),
      payload: {
        fromFundId: infaqId,
        toFundId: pengembanganId,
        principalAmount: 2000000,
        startDate: TODAY,
        dueDate: DUE,
        purpose: 'Kegiatan semester',
      },
    });
    expect(created.statusCode).toBe(201);
    loanId = created.json().data.id;

    const selfApprove = await app.inject({
      method: 'POST',
      url: `/v1/finance/loans/${loanId}/approve`,
      headers: bearer(adminToken),
    });
    expect(selfApprove.statusCode).toBe(403);

    const approved = await app.inject({
      method: 'POST',
      url: `/v1/finance/loans/${loanId}/approve`,
      headers: bearer(principalToken),
    });
    expect(approved.statusCode).toBe(200);

    const balances = await app.inject({
      method: 'GET',
      url: `/v1/finance/reports/fund-balances?asOf=${TODAY}`,
      headers: bearer(adminToken),
    });
    const byCode = Object.fromEntries(
      (balances.json().data as { code: string; balance: string }[]).map((row) => [
        row.code,
        Number(row.balance),
      ]),
    );
    expect(byCode.INFAQ).toBe(8000000);
    expect(byCode.PENGEMBANGAN).toBe(2000000);
  });

  it('mencicil dan melunasi pinjaman', async () => {
    const overpay = await app.inject({
      method: 'POST',
      url: `/v1/finance/loans/${loanId}/repay`,
      headers: bearer(adminToken),
      payload: { amount: 3000000, paidAt: `${TODAY}T10:00:00+07:00` },
    });
    expect(overpay.statusCode).toBe(400);

    const first = await app.inject({
      method: 'POST',
      url: `/v1/finance/loans/${loanId}/repay`,
      headers: bearer(adminToken),
      payload: { amount: 1000000, paidAt: `${TODAY}T10:00:00+07:00` },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toMatchObject({ outstanding: 1000000, status: 'active' });

    const second = await app.inject({
      method: 'POST',
      url: `/v1/finance/loans/${loanId}/repay`,
      headers: bearer(adminToken),
      payload: { amount: 1000000, paidAt: `${TODAY}T11:00:00+07:00` },
    });
    expect(second.json().data).toMatchObject({ outstanding: 0, status: 'paid' });

    const balances = await app.inject({
      method: 'GET',
      url: `/v1/finance/reports/fund-balances?asOf=${TODAY}`,
      headers: bearer(adminToken),
    });
    const byCode = Object.fromEntries(
      (balances.json().data as { code: string; balance: string }[]).map((row) => [
        row.code,
        Number(row.balance),
      ]),
    );
    expect(byCode.INFAQ).toBe(10000000);
    expect(byCode.PENGEMBANGAN).toBe(0);
  });

  it('menolak pencairan bila saldo pemberi kurang', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/finance/loans',
      headers: bearer(adminToken),
      payload: {
        fromFundId: pengembanganId,
        toFundId: infaqId,
        principalAmount: 500000,
        startDate: TODAY,
        dueDate: DUE,
      },
    });
    const approved = await app.inject({
      method: 'POST',
      url: `/v1/finance/loans/${created.json().data.id}/approve`,
      headers: bearer(principalToken),
    });
    expect(approved.statusCode).toBe(409);
    expect(approved.json().error.code).toBe('INSUFFICIENT_FUND');
  });
});
