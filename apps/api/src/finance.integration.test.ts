import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabaseUrl, withTenant } from './db.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // CI menyuntik env langsung.
}

const ownerUrl = process.env.DATABASE_URL;
const appPassword = process.env.APP_RW_PASSWORD;
if (!ownerUrl || !appPassword) throw new Error('DATABASE_URL / APP_RW_PASSWORD belum diisi');

const owner = new Pool({ connectionString: ownerUrl });
const app = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const schoolA = randomUUID();
const schoolB = randomUUID();

let userA: string;
let userB: string;
let cashA: string;
let revenueA: string;
let fundA: string;
let periodA: string;

const addAccount = async (
  school: string,
  code: string,
  type: string,
  normal: string,
  options: { cash?: boolean; custodian?: string | null; system?: boolean } = {},
) =>
  (
    await owner.query(
      `insert into accounts (school_id, code, name, type, normal_balance, is_cash,
                             custodian_user_id, is_system)
       values ($1, $2, $2, $3, $4, $5, $6, $7) returning id`,
      [
        school,
        code,
        type,
        normal,
        options.cash ?? false,
        options.custodian ?? null,
        options.system ?? false,
      ],
    )
  ).rows[0].id as string;

beforeAll(async () => {
  await owner.query(
    'insert into schools (id, code, name, level) values ($1, $2, $3, $4), ($5, $6, $7, $8)',
    [
      schoolA,
      `F${id}A`,
      'Tenant Finansial A',
      'MTs',
      schoolB,
      `F${id}B`,
      'Tenant Finansial B',
      'MTs',
    ],
  );
  const insertUser = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, 'x', username],
      )
    ).rows[0].id as string;
  userA = await insertUser(schoolA, `fin_a_${id}`);
  userB = await insertUser(schoolB, `fin_b_${id}`);

  cashA = await addAccount(schoolA, 'KAS_TU', 'asset', 'debit', {
    cash: true,
    custodian: userA,
    system: true,
  });
  revenueA = await addAccount(schoolA, 'PENDAPATAN', 'revenue', 'credit', { system: true });
  fundA = (
    await owner.query(
      "insert into fund_components (school_id, code, name, kind) values ($1, 'INFAQ', 'Infaq', 'other_income') returning id",
      [schoolA],
    )
  ).rows[0].id as string;
  periodA = (
    await owner.query(
      "insert into fiscal_periods (school_id, period_start, period_end) values ($1, '2027-01-01', '2027-01-31') returning id",
      [schoolA],
    )
  ).rows[0].id as string;

  // Tenant B cukup untuk uji RLS.
  await addAccount(schoolB, 'KAS_TU', 'asset', 'debit', {
    cash: true,
    custodian: userB,
    system: true,
  });
});

afterAll(async () => {
  const ids = [[schoolA, schoolB]];
  // Jurnal posted sengaja tidak bisa dihapus; matikan trigger hanya untuk bersih-bersih tes.
  const client = await owner.connect();
  await client.query('set session_replication_role = replica');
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
    'accounts',
    'fund_components',
    'fiscal_periods',
    'document_sequences',
    'finance_settings',
    'idempotency_keys',
  ]) {
    await client.query(`delete from ${table} where school_id = any($1::uuid[])`, ids);
  }
  await client.query('delete from users where school_id = any($1::uuid[])', ids);
  await client.query('delete from schools where id = any($1::uuid[])', ids);
  await client.query('set session_replication_role = origin');
  client.release();
  await owner.end();
  await app.end();
});

const entry = (date = '2027-01-05') => ({
  id: randomUUID(),
  no: `JE-${randomUUID().slice(0, 8)}`,
  date,
});

const insertEntry = (client: PoolClient, data: ReturnType<typeof entry>) =>
  client.query(
    `insert into journal_entries
       (id, school_id, entry_no, entry_date, description, source_type, created_by)
     values ($1, $2, $3, $4, 'Uji jurnal', 'adjustment', $5)`,
    [data.id, schoolA, data.no, data.date, userA],
  );

const insertLine = (
  client: PoolClient,
  entryId: string,
  lineNo: number,
  account: string,
  debit: number,
  credit: number,
  fund: string | null,
) =>
  client.query(
    `insert into journal_lines
       (school_id, entry_id, line_no, account_id, fund_component_id, debit, credit)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [schoolA, entryId, lineNo, account, fund, debit, credit],
  );

describe('integritas jurnal', () => {
  it('menolak jurnal tidak balance saat commit', async () => {
    const data = entry();
    await expect(
      withTenant(app, schoolA, async (client) => {
        await insertEntry(client, data);
        await insertLine(client, data.id, 1, cashA, 100, 0, null);
        await insertLine(client, data.id, 2, revenueA, 0, 90, fundA);
      }),
    ).rejects.toThrow(/JOURNAL_NOT_BALANCED/);
  });

  it('memposting jurnal balance lalu mengunci entri dan baris', async () => {
    const data = entry();
    await withTenant(app, schoolA, async (client) => {
      await insertEntry(client, data);
      await insertLine(client, data.id, 1, cashA, 100, 0, null);
      await insertLine(client, data.id, 2, revenueA, 0, 100, fundA);
      await client.query("update journal_entries set status = 'posted' where id = $1", [data.id]);
    });

    await expect(
      withTenant(app, schoolA, (client) =>
        client.query('update journal_lines set debit = 5 where entry_id = $1', [data.id]),
      ),
    ).rejects.toThrow(/POSTED_LINES_IMMUTABLE/);

    await expect(
      withTenant(app, schoolA, (client) =>
        client.query('delete from journal_entries where id = $1', [data.id]),
      ),
    ).rejects.toThrow(/POSTED_ENTRY_IMMUTABLE/);
  });

  it('menegakkan dimensi dana sesuai tipe akun', async () => {
    const missingFund = entry();
    await expect(
      withTenant(app, schoolA, async (client) => {
        await insertEntry(client, missingFund);
        await insertLine(client, missingFund.id, 1, cashA, 10, 0, null);
        await insertLine(client, missingFund.id, 2, revenueA, 0, 10, null);
      }),
    ).rejects.toThrow(/FUND_REQUIRED_FOR_revenue/);

    const fundOnAsset = entry();
    await expect(
      withTenant(app, schoolA, async (client) => {
        await insertEntry(client, fundOnAsset);
        await insertLine(client, fundOnAsset.id, 1, cashA, 10, 0, fundA);
        await insertLine(client, fundOnAsset.id, 2, revenueA, 0, 10, fundA);
      }),
    ).rejects.toThrow(/FUND_NOT_ALLOWED_FOR_asset/);
  });

  it('menolak posting ke periode tertutup', async () => {
    await owner.query("update fiscal_periods set status = 'closed' where id = $1", [periodA]);
    const data = entry();
    await expect(withTenant(app, schoolA, (client) => insertEntry(client, data))).rejects.toThrow(
      /PERIOD_CLOSED/,
    );
    await owner.query("update fiscal_periods set status = 'open' where id = $1", [periodA]);
  });

  it('menomori dokumen secara atomik', async () => {
    const [first, second] = await withTenant(app, schoolA, async (client) => {
      const a = await client.query<{ next_document_no: string }>(
        "select next_document_no($1, 'receipt', '2027-01')",
        [schoolA],
      );
      const b = await client.query<{ next_document_no: string }>(
        "select next_document_no($1, 'receipt', '2027-01')",
        [schoolA],
      );
      return [Number(a.rows[0]!.next_document_no), Number(b.rows[0]!.next_document_no)];
    });
    expect(second).toBe(first + 1);
  });

  it('menolak tulis dan baca lintas tenant', async () => {
    await expect(
      withTenant(app, schoolA, (client) =>
        client.query(
          "insert into fund_components (school_id, code, name, kind) values ($1, 'X', 'X', 'other_income')",
          [schoolB],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);

    const rows = await withTenant(app, schoolA, (client) =>
      client.query('select code from fund_components'),
    );
    expect(rows.rows).toEqual([{ code: 'INFAQ' }]);
  });
});
