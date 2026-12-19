import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerExpenseRoutes } from './finance/expenses.js';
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

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const code = `EX${id}`;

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
registerExpenseRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let adminToken: string;
let principalToken: string;
let teacherToken: string;
let wakaToken: string;
let fundInfaq: string;
let fundPengembangan: string;
let kasTu: string;
let adminId: string;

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
      "insert into schools (code, name, level) values ($1, 'Tenant Expense API', 'MTs') returning id",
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
  adminId = await insert(`exp_admin_${id}`, 'school_admin');
  await insert(`exp_principal_${id}`, 'principal');
  await insert(`exp_guru_${id}`, 'teacher_staff');
  const wakaId = await insert(`exp_waka_${id}`, 'teacher_staff');
  adminToken = await login(`exp_admin_${id}`);
  principalToken = await login(`exp_principal_${id}`);
  teacherToken = await login(`exp_guru_${id}`);
  wakaToken = await login(`exp_waka_${id}`);

  await owner.query(
    `insert into user_sub_roles (school_id, user_id, sub_role_id, created_by)
     select $1, $2, sr.id, $3 from sub_roles sr
      where sr.code = 'waka_pengembangan' and sr.school_id is null`,
    [schoolId, wakaId, adminId],
  );

  const setup = await app.inject({
    method: 'POST',
    url: '/v1/finance/setup',
    headers: bearer(adminToken),
  });
  expect(setup.statusCode).toBe(200);

  const funds = await owner.query(
    "select id, code from fund_components where school_id = $1 and code in ('INFAQ', 'PENGEMBANGAN')",
    [schoolId],
  );
  fundInfaq = funds.rows.find((row) => row.code === 'INFAQ')!.id;
  fundPengembangan = funds.rows.find((row) => row.code === 'PENGEMBANGAN')!.id;
  await owner.query(
    `insert into assignments
       (school_id, user_id, permission_code, effect, resource_type, resource_id, created_by)
     values ($1, $2, 'finance.expense.record', 'grant', 'fund_component', $3, $4)`,
    [schoolId, wakaId, fundInfaq, adminId],
  );
  kasTu = (
    await owner.query("select id from accounts where school_id = $1 and code = 'KAS_TU'", [
      schoolId,
    ])
  ).rows[0].id;

  // Saldo awal 10 juta: Dr KAS_TU / Cr EKUITAS_DANA (dana INFAQ).
  const entryId = randomUUID();
  await owner.query(
    `insert into journal_entries
       (id, school_id, entry_no, entry_date, description, source_type, created_by)
     values ($1, $2, $3, $4, 'Saldo awal uji', 'opening', $5)`,
    [entryId, schoolId, `OPEN-${id}`, TODAY, adminId],
  );
  await owner.query(
    `insert into journal_lines
       (school_id, entry_id, line_no, account_id, fund_component_id, debit, credit)
     values ($1, $2, 1, $3, null, 10000000, 0),
            ($1, $2, 2, (select id from accounts where school_id = $1 and code = 'EKUITAS_DANA'), $4, 0, 10000000)`,
    [schoolId, entryId, kasTu, fundInfaq],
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
    'expense_requests',
    'internal_loans',
    'loan_installments',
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
    await client.query(`delete from ${table} where school_id = any($1::uuid[])`, ids);
  }
  await client.query('delete from credential_issuances where school_id = any($1::uuid[])', ids);
  await client.query('delete from credential_sequences where school_id = any($1::uuid[])', ids);
  await client.query('delete from assignments where school_id = any($1::uuid[])', ids);
  await client.query('delete from user_sub_roles where school_id = any($1::uuid[])', ids);
  await client.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await client.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await client.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await client.query('delete from media_files where school_id = any($1::uuid[])', ids);
  await client.query('delete from users where school_id = any($1::uuid[])', ids);
  await client.query('delete from schools where id = any($1::uuid[])', ids);
  await client.query('set session_replication_role = origin');
  client.release();
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

const createExpense = async (amount: number) => {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/finance/expenses',
    headers: bearer(adminToken),
    payload: {
      fundComponentId: fundInfaq,
      title: `Pengeluaran ${amount}`,
      category: 'operasional',
      amount,
      expenseDate: TODAY,
    },
  });
  return res;
};

const act = (path: string, token = adminToken, payload?: Record<string, unknown>) =>
  app.inject({
    method: 'POST',
    url: `/v1/finance/expenses/${path}`,
    headers: bearer(token),
    ...(payload ? { payload } : {}),
  });

describe('pengeluaran', () => {
  it('menolak guru dan membayar di bawah ambang tanpa approval principal', async () => {
    const forbidden = await app.inject({
      method: 'POST',
      url: '/v1/finance/expenses',
      headers: bearer(teacherToken),
      payload: {},
    });
    expect(forbidden.statusCode).toBe(403);

    const created = await createExpense(500000);
    expect(created.statusCode).toBe(201);
    const expenseId = created.json().data.id as string;

    expect((await act(`${expenseId}/submit`)).statusCode).toBe(200);
    const paid = await act(`${expenseId}/pay`, adminToken, { cashAccountId: kasTu });
    expect(paid.statusCode).toBe(200);
    expect(paid.json().data.status).toBe('paid');
  });

  it('pengeluaran di atas ambang wajib approval principal', async () => {
    const created = await createExpense(2000000);
    const expenseId = created.json().data.id as string;
    await act(`${expenseId}/submit`);

    const direct = await act(`${expenseId}/pay`, adminToken, { cashAccountId: kasTu });
    expect(direct.statusCode).toBe(409);
    expect(direct.json().error.code).toBe('APPROVAL_REQUIRED');

    const selfApprove = await act(`${expenseId}/approve`, adminToken);
    expect(selfApprove.statusCode).toBe(403);

    const approved = await act(`${expenseId}/approve`, principalToken);
    expect(approved.statusCode).toBe(200);

    const paid = await act(`${expenseId}/pay`, adminToken, { cashAccountId: kasTu });
    expect(paid.statusCode).toBe(200);
  });

  it('menolak saldo dana tidak cukup dan membatalkan via jurnal balik', async () => {
    const big = await createExpense(20000000);
    const bigId = big.json().data.id as string;
    await act(`${bigId}/submit`);
    await act(`${bigId}/approve`, principalToken);
    const insufficient = await act(`${bigId}/pay`, adminToken, { cashAccountId: kasTu });
    expect(insufficient.statusCode).toBe(409);
    expect(insufficient.json().error.code).toBe('INSUFFICIENT_FUND');

    const list = await app.inject({
      method: 'GET',
      url: '/v1/finance/expenses?status=paid',
      headers: bearer(adminToken),
    });
    const paidRow = (list.json().data as { id: string; amount: string }[]).find(
      (row) => Number(row.amount) === 500000,
    )!;
    const voided = await act(`${paidRow.id}/void`, adminToken, { reason: 'Salah input' });
    expect(voided.statusCode).toBe(200);

    const balances = await app.inject({
      method: 'GET',
      url: `/v1/finance/reports/fund-balances?asOf=${TODAY}`,
      headers: bearer(adminToken),
    });
    const infaq = (balances.json().data as { code: string; balance: string }[]).find(
      (row) => row.code === 'INFAQ',
    )!;
    // 10jt - 2jt (yang 500rb sudah dibalik) = 8jt
    expect(Number(infaq.balance)).toBe(8000000);
  });

  it('membatasi waka_pengembangan hanya pada dana yang di-assign', async () => {
    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: bearer(wakaToken),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.permissions).toContain('finance.expense.record');
    expect(me.json().data.permissions).not.toContain('finance.expense.approve');

    const context = await app.inject({
      method: 'GET',
      url: '/v1/finance/expense-context',
      headers: bearer(wakaToken),
    });
    expect(context.statusCode).toBe(200);
    expect((context.json().data.funds as { code: string }[]).map((fund) => fund.code)).toEqual([
      'INFAQ',
    ]);
    expect(context.json().data.accounts.length).toBeGreaterThanOrEqual(1);
    expect(context.json().data.settings.principal_approval_threshold).toBeTruthy();

    const allowed = await app.inject({
      method: 'POST',
      url: '/v1/finance/expenses',
      headers: bearer(wakaToken),
      payload: {
        fundComponentId: fundInfaq,
        title: 'Pengeluaran waka INFAQ',
        category: 'operasional',
        amount: 50000,
        expenseDate: TODAY,
      },
    });
    expect(allowed.statusCode).toBe(201);
    const allowedId = allowed.json().data.id as string;

    const denied = await app.inject({
      method: 'POST',
      url: '/v1/finance/expenses',
      headers: bearer(wakaToken),
      payload: {
        fundComponentId: fundPengembangan,
        title: 'Pengeluaran waka PENGEMBANGAN',
        category: 'kegiatan',
        amount: 50000,
        expenseDate: TODAY,
      },
    });
    expect(denied.statusCode).toBe(403);

    const approveDenied = await act(`${allowedId}/approve`, wakaToken);
    expect(approveDenied.statusCode).toBe(403);
    expect((await act(`${allowedId}/submit`, wakaToken)).statusCode).toBe(200);

    const otherFund = await app.inject({
      method: 'POST',
      url: '/v1/finance/expenses',
      headers: bearer(adminToken),
      payload: {
        fundComponentId: fundPengembangan,
        title: 'Pengeluaran admin PENGEMBANGAN',
        category: 'kegiatan',
        amount: 60000,
        expenseDate: TODAY,
      },
    });
    expect(otherFund.statusCode).toBe(201);

    const list = await app.inject({
      method: 'GET',
      url: '/v1/finance/expenses',
      headers: bearer(wakaToken),
    });
    expect(list.statusCode).toBe(200);
    const rows = list.json().data as { id: string; fund_component_id: string }[];
    expect(rows.every((row) => row.fund_component_id === fundInfaq)).toBe(true);
    expect(rows.map((row) => row.id)).toContain(allowedId);
    expect(rows.map((row) => row.id)).not.toContain(otherFund.json().data.id);
  });

  it('mengembalikan URL bukti pengeluaran dan menolak media asing', async () => {
    const mediaId = randomUUID();
    const storageKey = `${schoolId}/${randomUUID()}.png`;
    await owner.query(
      `insert into media_files (id, school_id, storage_key, mime, size_bytes, sha256)
       values ($1, $2, $3, 'image/png', 100, 'abc')`,
      [mediaId, schoolId, storageKey],
    );
    const created = await app.inject({
      method: 'POST',
      url: '/v1/finance/expenses',
      headers: bearer(adminToken),
      payload: {
        fundComponentId: fundInfaq,
        title: 'Pengeluaran berbukti',
        category: 'operasional',
        amount: 25000,
        expenseDate: TODAY,
        receiptMediaId: mediaId,
      },
    });
    expect(created.statusCode).toBe(201);
    const expenseId = created.json().data.id as string;

    const list = await app.inject({
      method: 'GET',
      url: '/v1/finance/expenses?status=draft',
      headers: bearer(adminToken),
    });
    expect(list.statusCode).toBe(200);
    const row = (
      list.json().data as {
        id: string;
        receipt_url: string | null;
        receipt_media_id: string | null;
      }[]
    ).find((item) => item.id === expenseId)!;
    expect(row.receipt_media_id).toBe(mediaId);
    expect(row.receipt_url).toBe(`/media/${storageKey}`);

    const missing = await app.inject({
      method: 'POST',
      url: '/v1/finance/expenses',
      headers: bearer(adminToken),
      payload: {
        fundComponentId: fundInfaq,
        title: 'Tanpa media',
        category: 'operasional',
        amount: 25000,
        expenseDate: TODAY,
        receiptMediaId: randomUUID(),
      },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('MEDIA_NOT_FOUND');
  });
});
