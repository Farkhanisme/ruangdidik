import type { Pool } from 'pg';
import { withTenant } from '../db.js';

interface AccountSeed {
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  normalBalance: 'debit' | 'credit';
  isCash?: boolean;
}

const ACCOUNTS: AccountSeed[] = [
  { code: 'KAS_TU', name: 'Kas TU', type: 'asset', normalBalance: 'debit', isCash: true },
  { code: 'BANK_UTAMA', name: 'Bank Utama', type: 'asset', normalBalance: 'debit', isCash: true },
  { code: 'PENDAPATAN_DANA', name: 'Pendapatan Dana', type: 'revenue', normalBalance: 'credit' },
  { code: 'EKUITAS_DANA', name: 'Ekuitas Dana', type: 'equity', normalBalance: 'credit' },
  {
    code: 'LIAB_KREDIT_SISWA',
    name: 'Kredit Siswa',
    type: 'liability',
    normalBalance: 'credit',
  },
  { code: 'BEBAN_OPERASIONAL', name: 'Beban Operasional', type: 'expense', normalBalance: 'debit' },
  { code: 'BEBAN_KEGIATAN', name: 'Beban Kegiatan', type: 'expense', normalBalance: 'debit' },
  { code: 'BEBAN_KONSUMSI', name: 'Beban Konsumsi', type: 'expense', normalBalance: 'debit' },
  { code: 'BEBAN_LAIN', name: 'Beban Lain-lain', type: 'expense', normalBalance: 'debit' },
];

const FUNDS = [
  { code: 'INFAQ', name: 'Infaq', kind: 'other_income' },
  { code: 'PENGEMBANGAN', name: 'Pengembangan', kind: 'development' },
  { code: 'DIKTAT', name: 'Diktat', kind: 'exam' },
  { code: 'KESISWAAN', name: 'Kesiswaan', kind: 'operational' },
] as const;

export interface FinanceSetupResult {
  accounts: number;
  funds: number;
  periodId: string;
  settingsCreated: boolean;
}

/**
 * Onboarding keuangan idempoten: akun standar, empat komponen dana, pengaturan
 * default, dan periode bulan berjalan. Aman dipanggil berulang.
 */
export async function setupFinance(
  pool: Pool,
  schoolId: string,
  actorUserId: string,
): Promise<FinanceSetupResult> {
  return withTenant(pool, schoolId, async (client) => {
    for (const account of ACCOUNTS) {
      await client.query(
        `insert into accounts
           (school_id, code, name, type, normal_balance, is_cash, custodian_user_id, is_system)
         values ($1, $2, $3, $4, $5, $6, $7, true)
         on conflict (school_id, code) do nothing`,
        [
          schoolId,
          account.code,
          account.name,
          account.type,
          account.normalBalance,
          account.isCash ?? false,
          account.isCash ? actorUserId : null,
        ],
      );
    }
    for (const fund of FUNDS) {
      await client.query(
        `insert into fund_components (school_id, code, name, kind)
         values ($1, $2, $3, $4)
         on conflict (school_id, code) do nothing`,
        [schoolId, fund.code, fund.name, fund.kind],
      );
    }

    const { rows: cash } = await client.query<{ id: string; code: string }>(
      "select id, code from accounts where code in ('KAS_TU', 'BANK_UTAMA')",
    );
    const cashId = cash.find((row) => row.code === 'KAS_TU')?.id ?? null;
    const bankId = cash.find((row) => row.code === 'BANK_UTAMA')?.id ?? null;
    const existingSettings = await client.query(
      'select 1 from finance_settings where school_id = $1',
      [schoolId],
    );
    await client.query(
      `insert into finance_settings
         (school_id, default_cash_account_id, default_bank_account_id)
       values ($1, $2, $3)
       on conflict (school_id) do update
         set default_cash_account_id = coalesce(finance_settings.default_cash_account_id, excluded.default_cash_account_id),
             default_bank_account_id = coalesce(finance_settings.default_bank_account_id, excluded.default_bank_account_id)`,
      [schoolId, cashId, bankId],
    );

    const { rows: school } = await client.query<{ timezone: string }>(
      'select timezone from schools where id = $1',
      [schoolId],
    );
    const timezone = school[0]?.timezone ?? 'Asia/Jakarta';
    const { rows: periods } = await client.query<{ id: string }>(
      `insert into fiscal_periods (school_id, period_start, period_end)
       select $1,
              date_trunc('month', now() at time zone $2)::date,
              (date_trunc('month', now() at time zone $2) + interval '1 month - 1 day')::date
       on conflict (school_id, period_start) do nothing
       returning id`,
      [schoolId, timezone],
    );
    const periodId =
      periods[0]?.id ??
      (
        await client.query<{ id: string }>(
          `select id from fiscal_periods
            where school_id = $1 and now() at time zone $2 between period_start and period_end
            order by period_start desc limit 1`,
          [schoolId, timezone],
        )
      ).rows[0]?.id;
    if (!periodId) throw new Error('Periode fiskal gagal dibuat');

    const { rows: counts } = await client.query<{ accounts: string; funds: string }>(
      `select
         (select count(*) from accounts)::text as accounts,
         (select count(*) from fund_components)::text as funds`,
    );

    return {
      accounts: Number(counts[0]!.accounts),
      funds: Number(counts[0]!.funds),
      periodId,
      settingsCreated: existingSettings.rowCount === 0,
    };
  });
}
