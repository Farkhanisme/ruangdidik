import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerLoanRoutes } from './finance/loans.js';
import { registerFinanceRoutes } from './finance/routes.js';
import { registerReportRoutes } from './finance/reports.js';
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
const codeA = `RA${id}`;
const codeB = `RB${id}`;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerFinanceRoutes(app, { pool: db, secret: SECRET, can });
registerLoanRoutes(app, { pool: db, secret: SECRET, can });
registerReportRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolA: string;
let schoolB: string;
let adminA: string;
let adminTokenA: string;
let adminTokenB: string;
let infaqA: string;
let pengembanganA: string;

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
  schoolA = await insertSchool(codeA, 'Tenant Laporan A');
  schoolB = await insertSchool(codeB, 'Tenant Laporan B');

  const insertUser = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, hash, username],
      )
    ).rows[0].id as string;
  adminA = await insertUser(schoolA, `ra_admin_${id}`);
  const adminB = await insertUser(schoolB, `rb_admin_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($3, $4, 'school_admin')",
    [schoolA, adminA, schoolB, adminB],
  );
  adminTokenA = await login(codeA, `ra_admin_${id}`);
  adminTokenB = await login(codeB, `rb_admin_${id}`);

  for (const token of [adminTokenA, adminTokenB]) {
    const setup = await app.inject({
      method: 'POST',
      url: '/v1/finance/setup',
      headers: bearer(token),
    });
    expect(setup.statusCode).toBe(200);
  }

  const funds = await owner.query<{ id: string; code: string }>(
    'select id, code from fund_components where school_id = $1',
    [schoolA],
  );
  infaqA = funds.rows.find((row) => row.code === 'INFAQ')!.id;
  pengembanganA = funds.rows.find((row) => row.code === 'PENGEMBANGAN')!.id;
  const accounts = await owner.query<{ id: string; code: string }>(
    'select id, code from accounts where school_id = $1',
    [schoolA],
  );
  const account = (code: string) => accounts.rows.find((row) => row.code === code)!.id;
  const kas = account('KAS_TU');
  const equity = account('EKUITAS_DANA');
  const liability = account('LIAB_KREDIT_SISWA');

  const postEntry = async (
    no: string,
    description: string,
    lines: { accountId: string; fundId: string | null; debit: number; credit: number }[],
  ) => {
    const entryId = randomUUID();
    const client = await owner.connect();
    try {
      await client.query('begin');
      await client.query(
        `insert into journal_entries
           (id, school_id, entry_no, entry_date, description, source_type, created_by)
         values ($1, $2, $3, $4, $5, 'opening', $6)`,
        [entryId, schoolA, no, TODAY, description, adminA],
      );
      for (const [index, line] of lines.entries()) {
        await client.query(
          `insert into journal_lines
             (school_id, entry_id, line_no, account_id, fund_component_id, debit, credit)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [schoolA, entryId, index + 1, line.accountId, line.fundId, line.debit, line.credit],
        );
      }
      await client.query(
        "update journal_entries set status = 'posted', posted_by = $2, posted_at = now() where id = $1",
        [entryId, adminA],
      );
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  };
  await postEntry(`OPEN-1-${id}`, 'Saldo awal', [
    { accountId: kas, fundId: null, debit: 1_000_000, credit: 0 },
    { accountId: equity, fundId: infaqA, debit: 0, credit: 1_000_000 },
  ]);
  await postEntry(`OPEN-2-${id}`, 'Kredit siswa', [
    { accountId: kas, fundId: null, debit: 500_000, credit: 0 },
    { accountId: liability, fundId: null, debit: 0, credit: 500_000 },
  ]);

  const loan = await app.inject({
    method: 'POST',
    url: '/v1/finance/loans',
    headers: bearer(adminTokenA),
    payload: {
      fromFundId: infaqA,
      toFundId: pengembanganA,
      principalAmount: 200000,
      startDate: TODAY,
      dueDate: DUE,
      purpose: 'Uji laporan pinjaman',
    },
  });
  expect(loan.statusCode).toBe(201);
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

describe('laporan keuangan lanjutan', () => {
  it('mengembalikan laporan pinjaman dan terisolasi antar-tenant', async () => {
    const a = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/loans',
      headers: bearer(adminTokenA),
    });
    expect(a.statusCode).toBe(200);
    expect(a.json().data).toMatchObject({
      totalPrincipal: 200000,
      totalOutstanding: 200000,
    });
    expect(a.json().data.rows).toHaveLength(1);
    expect(a.json().data.rows[0]).toMatchObject({
      from_fund_code: 'INFAQ',
      to_fund_code: 'PENGEMBANGAN',
      purpose: 'Uji laporan pinjaman',
    });

    const b = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/loans',
      headers: bearer(adminTokenB),
    });
    expect(b.statusCode).toBe(200);
    expect(b.json().data).toMatchObject({ totalPrincipal: 0, totalOutstanding: 0, rows: [] });
  });

  it('menghitung neraca seimbang aset sama dengan liabilitas plus ekuitas', async () => {
    const a = await app.inject({
      method: 'GET',
      url: `/v1/finance/reports/balance-sheet?asOf=${TODAY}`,
      headers: bearer(adminTokenA),
    });
    expect(a.statusCode).toBe(200);
    expect(a.json().data).toMatchObject({
      assets: { total: 1500000 },
      liabilities: { total: 500000 },
      equity: { total: 1000000 },
      balanced: true,
      difference: 0,
    });

    const b = await app.inject({
      method: 'GET',
      url: `/v1/finance/reports/balance-sheet?asOf=${TODAY}`,
      headers: bearer(adminTokenB),
    });
    expect(b.statusCode).toBe(200);
    expect(b.json().data).toMatchObject({
      assets: { total: 0 },
      liabilities: { total: 0 },
      equity: { total: 0 },
      balanced: true,
    });
  });

  it('menampilkan audit trail keuangan dan mengekspor XLSX lengkap', async () => {
    const auditA = await app.inject({
      method: 'GET',
      url: `/v1/finance/reports/audit-trail?from=${TODAY}&to=${TODAY}&limit=50`,
      headers: bearer(adminTokenA),
    });
    expect(auditA.statusCode).toBe(200);
    const actions = (auditA.json().data as { action: string }[]).map((row) => row.action);
    expect(actions).toContain('finance.setup');
    expect(actions).toContain('finance.loan.proposed');

    const auditB = await app.inject({
      method: 'GET',
      url: `/v1/finance/reports/audit-trail?from=${TODAY}&to=${TODAY}&limit=50`,
      headers: bearer(adminTokenB),
    });
    expect(auditB.statusCode).toBe(200);
    expect(
      (auditB.json().data as { action: string }[]).some(
        (row) => row.action === 'finance.loan.proposed',
      ),
    ).toBe(false);

    const exported = await app.inject({
      method: 'GET',
      url: `/v1/finance/reports/export?from=${TODAY}&to=${TODAY}`,
      headers: bearer(adminTokenA),
    });
    expect(exported.statusCode).toBe(200);
    expect(exported.headers['content-type']).toContain('spreadsheetml');
    expect(exported.rawPayload.subarray(0, 2).toString()).toBe('PK');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(exported.rawPayload as never);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      'Buku Kas',
      'Saldo Dana',
      'Tunggakan',
      'Rekap Pembayaran',
      'Pinjaman',
      'Neraca',
      'Audit Trail',
    ]);
  });
});
