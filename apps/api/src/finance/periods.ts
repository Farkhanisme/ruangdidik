import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';
import { authorize, createPostedEntry, meta, periodOf, type JournalLine } from './payments.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const idParams = z.object({ id: z.string().regex(UUID) });
const reasonBody = z.object({ reason: z.string().trim().min(1).max(500) });
const openingBody = z.object({
  cutoverDate: z.string().regex(DATE),
  cashBalances: z
    .array(z.object({ accountId: z.string().regex(UUID), balance: z.number().int().min(0) }))
    .min(1)
    .max(50),
  fundBalances: z
    .array(z.object({ fundComponentId: z.string().regex(UUID), balance: z.number().int().min(0) }))
    .min(1)
    .max(50),
});
const adjustmentBody = z.object({
  cashAccountId: z.string().regex(UUID),
  fundComponentId: z.string().regex(UUID),
  actualBalance: z.number().int().min(0),
  reason: z.string().trim().min(1).max(500),
  adjustedAt: z.string().datetime({ offset: true }).optional(),
});

export interface PeriodDeps {
  pool: Pool;
  secret: string;
  can: Can;
}

async function lockPeriod(
  client: PoolClient,
  schoolId: string,
  date: string,
): Promise<{ id: string; status: string }> {
  const { rows } = await client.query<{ id: string; status: string }>(
    `select id, status from fiscal_periods
      where school_id = $1 and $2::date between period_start and period_end
      for update`,
    [schoolId, date],
  );
  if (!rows[0]) throw new DomainError('PERIOD_NOT_FOUND', 'Periode fiskal belum ada', 409);
  return rows[0];
}

export function registerPeriodRoutes(app: FastifyInstance, deps: PeriodDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/finance/cash-balances', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select a.id, a.code, a.name,
                coalesce(b.balance, 0)::numeric(18, 2) as balance
           from accounts a
           left join (
             select l.account_id, sum(l.debit - l.credit) as balance
               from journal_lines l
               join journal_entries e on e.id = l.entry_id and e.status = 'posted'
              group by l.account_id
           ) b on b.account_id = a.id
          where a.is_cash and a.is_active
          order by a.code`,
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.post('/v1/finance/periods/:id/close', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.period.close');
    const params = idParams.safeParse(request.params);
    const body = reasonBody.safeParse(request.body);
    if (!params.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Alasan tutup buku wajib diisi', 400);
    }
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{ id: string; status: string }>(
        `select id, status from fiscal_periods where id = $1 for update`,
        [params.data.id],
      );
      const period = rows[0];
      if (!period) throw new DomainError('PERIOD_NOT_FOUND', 'Periode tidak ditemukan', 404);
      if (period.status !== 'open') {
        throw new DomainError('PERIOD_ALREADY_CLOSED', 'Periode sudah ditutup', 409);
      }
      const updated = await client.query<{ closed_at: string }>(
        `update fiscal_periods
            set status = 'closed', closed_by = $2, closed_at = now(), close_reason = $3
          where id = $1
          returning closed_at`,
        [period.id, actor.userId, body.data.reason],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.period.closed',
        entityType: 'fiscal_period',
        entityId: period.id,
        after: { reason: body.data.reason },
        ...meta(request),
      });
      return {
        id: period.id,
        status: 'closed',
        closedAt: updated.rows[0]!.closed_at,
        reason: body.data.reason,
      };
    });
    return reply.send({ data });
  });

  app.post('/v1/finance/periods/:id/reopen', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.period.close');
    const params = idParams.safeParse(request.params);
    const body = reasonBody.safeParse(request.body);
    if (!params.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Alasan buka kembali wajib diisi', 400);
    }
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{ id: string; status: string }>(
        `select id, status from fiscal_periods where id = $1 for update`,
        [params.data.id],
      );
      const period = rows[0];
      if (!period) throw new DomainError('PERIOD_NOT_FOUND', 'Periode tidak ditemukan', 404);
      if (period.status !== 'closed') {
        throw new DomainError('PERIOD_NOT_CLOSED', 'Periode belum ditutup', 409);
      }
      const updated = await client.query<{ reopened_at: string }>(
        `update fiscal_periods
            set status = 'open', closed_by = null, closed_at = null, close_reason = null,
                reopened_by = $2, reopened_at = now(), reopen_reason = $3
          where id = $1
          returning reopened_at`,
        [period.id, actor.userId, body.data.reason],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.period.reopened',
        entityType: 'fiscal_period',
        entityId: period.id,
        after: { reason: body.data.reason },
        ...meta(request),
      });
      return {
        id: period.id,
        status: 'open',
        reopenedAt: updated.rows[0]!.reopened_at,
        reason: body.data.reason,
      };
    });
    return reply.send({ data });
  });

  app.post('/v1/finance/cash-adjustments', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const body = adjustmentBody.safeParse(request.body);
    if (!body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data penyesuaian kas tidak valid', 400);
    }
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const cash = await client.query<{
        id: string;
        code: string;
        name: string;
        is_cash: boolean;
        is_active: boolean;
      }>(`select id, code, name, is_cash, is_active from accounts where id = $1 for update`, [
        body.data.cashAccountId,
      ]);
      const account = cash.rows[0];
      if (!account) throw new DomainError('ACCOUNT_NOT_FOUND', 'Akun kas tidak ditemukan', 404);
      if (!account.is_cash) {
        throw new DomainError('NOT_CASH_ACCOUNT', 'Akun penyesuaian harus akun kas/bank', 400);
      }
      if (!account.is_active) {
        throw new DomainError('ACCOUNT_INACTIVE', 'Akun kas tidak aktif', 409);
      }
      const fund = await client.query<{ id: string; code: string; name: string }>(
        `select id, code, name from fund_components where id = $1 and is_active`,
        [body.data.fundComponentId],
      );
      if (!fund.rows[0]) {
        throw new DomainError('FUND_NOT_FOUND', 'Komponen dana tidak ditemukan', 404);
      }

      const at = body.data.adjustedAt ?? new Date().toISOString();
      const periodDate = await periodOf(client, request.auth.schoolId, at);
      const period = await lockPeriod(client, request.auth.schoolId, periodDate.entry_date);
      if (period.status !== 'open') {
        throw new DomainError('PERIOD_CLOSED', 'Periode fiskal sudah ditutup', 409);
      }

      const balance = await client.query<{ balance: string }>(
        `select coalesce(sum(l.debit - l.credit), 0) as balance
           from journal_lines l
           join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where l.account_id = $1 and e.entry_date <= $2`,
        [account.id, periodDate.entry_date],
      );
      const bookBalance = Number(balance.rows[0]?.balance ?? 0);
      const difference = body.data.actualBalance - bookBalance;
      if (difference === 0) {
        throw new DomainError('NO_VARIANCE', 'Saldo fisik sama dengan saldo sistem', 409);
      }
      const equity = await client.query<{ id: string }>(
        `select id from accounts where code = 'EKUITAS_DANA' and is_active`,
      );
      if (!equity.rows[0]) {
        throw new DomainError('CHART_NOT_READY', 'Akun ekuitas dana belum ada', 409);
      }
      const amount = Math.abs(difference);
      const journalEntryId = await createPostedEntry(client, request.auth.schoolId, actor.userId, {
        entryDate: periodDate.entry_date,
        periodKey: periodDate.period_key,
        description: `Penyesuaian kas ${account.code}`,
        sourceType: 'adjustment',
        sourceId: null,
        lines:
          difference > 0
            ? [
                {
                  accountId: account.id,
                  fundComponentId: null,
                  debit: amount,
                  credit: 0,
                  memo: 'Kas fisik lebih dari catatan',
                },
                {
                  accountId: equity.rows[0].id,
                  fundComponentId: fund.rows[0].id,
                  debit: 0,
                  credit: amount,
                  memo: body.data.reason,
                },
              ]
            : [
                {
                  accountId: equity.rows[0].id,
                  fundComponentId: fund.rows[0].id,
                  debit: amount,
                  credit: 0,
                  memo: body.data.reason,
                },
                {
                  accountId: account.id,
                  fundComponentId: null,
                  debit: 0,
                  credit: amount,
                  memo: 'Kas fisik kurang dari catatan',
                },
              ],
      });
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.cash.adjusted',
        entityType: 'account',
        entityId: account.id,
        after: {
          bookBalance,
          actualBalance: body.data.actualBalance,
          difference,
          fundComponentId: fund.rows[0].id,
          journalEntryId,
          periodId: period.id,
          periodKey: periodDate.period_key,
          reason: body.data.reason,
        },
        ...meta(request),
      });
      return {
        journalEntryId,
        entryDate: periodDate.entry_date,
        periodKey: periodDate.period_key,
        bookBalance,
        actualBalance: body.data.actualBalance,
        difference,
      };
    });
    return reply.send({ data });
  });

  app.get('/v1/finance/opening', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{
        id: string;
        entry_no: string;
        entry_date: string;
      }>(
        `select id, entry_no, entry_date
           from journal_entries
          where source_type = 'opening' and status = 'posted'
          order by entry_date, entry_no
          limit 1`,
      );
      return rows[0] ? { posted: true, ...rows[0] } : { posted: false };
    });
    return reply.send({ data });
  });

  app.post('/v1/finance/opening', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const body = openingBody.safeParse(request.body);
    if (!body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data saldo awal tidak valid', 400);
    }
    const cashIds = body.data.cashBalances.map((row) => row.accountId);
    const fundIds = body.data.fundBalances.map((row) => row.fundComponentId);
    if (new Set(cashIds).size !== cashIds.length) {
      throw new DomainError('DUPLICATE_ACCOUNT', 'Akun kas duplikat', 400);
    }
    if (new Set(fundIds).size !== fundIds.length) {
      throw new DomainError('DUPLICATE_FUND', 'Komponen dana duplikat', 400);
    }

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      await client.query(
        `select pg_advisory_xact_lock(hashtextextended($1 || ':finance-opening', 0))`,
        [request.auth.schoolId],
      );
      const existing = await client.query(
        `select 1 from journal_entries
          where source_type = 'opening' and status = 'posted' limit 1`,
      );
      if (existing.rowCount) {
        throw new DomainError('OPENING_ALREADY_POSTED', 'Saldo awal sudah diposting', 409);
      }
      const period = await lockPeriod(client, request.auth.schoolId, body.data.cutoverDate);
      if (period.status !== 'open') {
        throw new DomainError('PERIOD_CLOSED', 'Periode fiskal sudah ditutup', 409);
      }

      const cashAccounts = await client.query<{
        id: string;
        code: string;
        name: string;
        is_cash: boolean;
        is_active: boolean;
      }>(
        `select id, code, name, is_cash, is_active
           from accounts where id = any($1::uuid[])`,
        [cashIds],
      );
      if (cashAccounts.rowCount !== cashIds.length) {
        throw new DomainError('ACCOUNT_NOT_FOUND', 'Akun kas tidak ditemukan', 404);
      }
      if (cashAccounts.rows.some((account) => !account.is_cash)) {
        throw new DomainError('NOT_CASH_ACCOUNT', 'Akun saldo awal harus akun kas/bank', 400);
      }
      if (cashAccounts.rows.some((account) => !account.is_active)) {
        throw new DomainError('ACCOUNT_INACTIVE', 'Akun kas tidak aktif', 409);
      }
      const funds = await client.query<{
        id: string;
        code: string;
        name: string;
        is_active: boolean;
      }>(
        `select id, code, name, is_active
           from fund_components where id = any($1::uuid[])`,
        [fundIds],
      );
      if (funds.rowCount !== fundIds.length || funds.rows.some((fund) => !fund.is_active)) {
        throw new DomainError('FUND_NOT_FOUND', 'Komponen dana tidak ditemukan', 404);
      }

      const debitCents = body.data.cashBalances.reduce((sum, row) => sum + row.balance * 100, 0);
      const creditCents = body.data.fundBalances.reduce((sum, row) => sum + row.balance * 100, 0);
      if (debitCents === 0) {
        throw new DomainError('VALIDATION_ERROR', 'Saldo awal tidak boleh nol', 400);
      }
      if (debitCents !== creditCents) {
        throw new DomainError(
          'OPENING_NOT_BALANCED',
          'Total debit dan kredit saldo awal harus sama',
          400,
        );
      }
      const revenue = await client.query<{ id: string }>(
        `select id from accounts where code = 'PENDAPATAN_DANA' and is_active`,
      );
      if (!revenue.rows[0]) {
        throw new DomainError('CHART_NOT_READY', 'Akun pendapatan dana belum ada', 409);
      }
      const cashCode = new Map(cashAccounts.rows.map((row) => [row.id, row.code]));
      const fundCode = new Map(funds.rows.map((row) => [row.id, row.code]));
      const lines: JournalLine[] = [
        ...body.data.cashBalances
          .filter((row) => row.balance > 0)
          .map((row) => ({
            accountId: row.accountId,
            fundComponentId: null,
            debit: row.balance,
            credit: 0,
            memo: `Saldo awal ${cashCode.get(row.accountId) ?? 'kas'}`,
          })),
        ...body.data.fundBalances
          .filter((row) => row.balance > 0)
          .map((row) => ({
            accountId: revenue.rows[0]!.id,
            fundComponentId: row.fundComponentId,
            debit: 0,
            credit: row.balance,
            memo: `Saldo awal dana ${fundCode.get(row.fundComponentId) ?? ''}`.trim(),
          })),
      ];
      const journalEntryId = await createPostedEntry(client, request.auth.schoolId, actor.userId, {
        entryDate: body.data.cutoverDate,
        periodKey: body.data.cutoverDate.slice(0, 7),
        description: 'Saldo awal cutover',
        sourceType: 'opening',
        sourceId: null,
        lines,
      });
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.opening.posted',
        entityType: 'journal_entry',
        entityId: journalEntryId,
        after: {
          cutoverDate: body.data.cutoverDate,
          debitTotal: debitCents / 100,
          creditTotal: creditCents / 100,
          cashBalances: body.data.cashBalances,
          fundBalances: body.data.fundBalances,
        },
        ...meta(request),
      });
      return {
        journalEntryId,
        cutoverDate: body.data.cutoverDate,
        debitTotal: debitCents / 100,
        creditTotal: creditCents / 100,
      };
    });
    return reply.status(201).send({ data });
  });
}
