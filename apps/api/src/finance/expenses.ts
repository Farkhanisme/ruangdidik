import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';
import { authorize, createPostedEntry, meta, periodOf } from './payments.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORY_ACCOUNT: Record<string, string> = {
  operasional: 'BEBAN_OPERASIONAL',
  kegiatan: 'BEBAN_KEGIATAN',
  konsumsi: 'BEBAN_KONSUMSI',
  lain: 'BEBAN_LAIN',
};

const expenseBody = z.object({
  fundComponentId: z.string().regex(UUID),
  title: z.string().min(1).max(200),
  description: z.string().max(1000).optional(),
  category: z.enum(['operasional', 'kegiatan', 'konsumsi', 'lain']),
  amount: z.number().int().positive(),
  expenseDate: z.string().regex(DATE),
  receiptMediaId: z.string().regex(UUID).optional(),
});

const expensePatch = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).nullable().optional(),
  category: z.enum(['operasional', 'kegiatan', 'konsumsi', 'lain']).optional(),
  amount: z.number().int().positive().optional(),
  expenseDate: z.string().regex(DATE).optional(),
  fundComponentId: z.string().regex(UUID).optional(),
  receiptMediaId: z.string().regex(UUID).nullable().optional(),
});

const payBody = z.object({ cashAccountId: z.string().regex(UUID) });
const voidBody = z.object({ reason: z.string().min(1).max(300) });
const rejectBody = z.object({ reason: z.string().min(1).max(300) });
const idParams = z.object({ id: z.string().regex(UUID) });
const listQuery = z.object({
  status: z.enum(['draft', 'submitted', 'approved', 'rejected', 'paid', 'void']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export interface ExpenseDeps {
  pool: Pool;
  secret: string;
  can: Can;
}

interface ExpenseRow {
  id: string;
  fund_component_id: string;
  title: string;
  description: string | null;
  category: string;
  amount: string;
  expense_date: string | Date;
  cash_account_id: string | null;
  receipt_media_id: string | null;
  status: string;
  requested_by: string;
  journal_entry_id: string | null;
}

async function loadExpense(client: PoolClient, id: string): Promise<ExpenseRow | null> {
  const { rows } = await client.query<ExpenseRow>(
    `select id, fund_component_id, title, description, category, amount, expense_date,
            cash_account_id, receipt_media_id, status, requested_by, journal_entry_id
       from expense_requests where id = $1 for update`,
    [id],
  );
  return rows[0] ?? null;
}

function actorOf(request: FastifyRequest) {
  return { schoolId: request.auth.schoolId, userId: request.auth.userId };
}

async function authorizeExpenseFund(can: Can, request: FastifyRequest, fundId: string) {
  const actor = actorOf(request);
  if (!(await can(actor, 'finance.expense.record', { type: 'fund_component', id: fundId }))) {
    throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
  }
  return actor;
}

async function readableExpenseFundIds(
  deps: ExpenseDeps,
  actor: { schoolId: string; userId: string },
): Promise<string[]> {
  const rows = await withTenant(deps.pool, actor.schoolId, async (client) => {
    const { rows } = await client.query<{ id: string }>('select id from fund_components');
    return rows;
  });
  const allowed: string[] = [];
  for (const row of rows) {
    if (
      await deps.can(actor, 'finance.expense.record', {
        type: 'fund_component',
        id: row.id,
      })
    ) {
      allowed.push(row.id);
    }
  }
  return allowed;
}

async function canRecordAnyExpense(deps: ExpenseDeps, request: FastifyRequest): Promise<boolean> {
  const actor = actorOf(request);
  if (await deps.can(actor, 'finance.expense.record')) return true;
  return (await readableExpenseFundIds(deps, actor)).length > 0;
}

async function authorizeExistingExpense(
  deps: ExpenseDeps,
  request: FastifyRequest,
  id: string,
): Promise<string> {
  const fundId = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
    const { rows } = await client.query<{ fund_component_id: string }>(
      'select fund_component_id from expense_requests where id = $1',
      [id],
    );
    return rows[0]?.fund_component_id ?? null;
  });
  if (!fundId) throw new DomainError('EXPENSE_NOT_FOUND', 'Pengeluaran tidak ada', 404);
  await authorizeExpenseFund(deps.can, request, fundId);
  return fundId;
}

async function assertOpenPeriod(
  client: PoolClient,
  schoolId: string,
  date: string,
): Promise<string> {
  const { rows } = await client.query<{ status: string }>(
    `select status from fiscal_periods
      where school_id = $1 and $2::date between period_start and period_end`,
    [schoolId, date],
  );
  if (!rows[0]) throw new DomainError('PERIOD_NOT_FOUND', 'Periode fiskal belum ada', 409);
  if (rows[0].status !== 'open') {
    throw new DomainError('PERIOD_CLOSED', 'Periode fiskal sudah ditutup', 409);
  }
  return date.slice(0, 7);
}

export function registerExpenseRoutes(app: FastifyInstance, deps: ExpenseDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/finance/expenses', { preHandler: guard }, async (request, reply) => {
    const actor = actorOf(request);
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Filter tidak valid', 400);
    const readAll = await deps.can(actor, 'finance.read');
    let fundIds: string[] | null = null;
    if (!readAll) {
      fundIds = await readableExpenseFundIds(deps, actor);
      if (fundIds.length === 0) {
        throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
      }
    }
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select e.id, e.title, e.description, e.category, e.amount, e.expense_date,
                e.status, e.fund_component_id, f.code as fund_code, f.name as fund_name,
                e.cash_account_id, a.name as cash_account_name, e.journal_entry_id,
                e.receipt_media_id, e.requested_by, u.full_name as requested_by_name,
                e.approved_by, e.approved_at, e.paid_at, e.created_at,
                case when m.id is null then null else '/media/' || m.storage_key end as receipt_url
           from expense_requests e
           join fund_components f on f.id = e.fund_component_id
           left join accounts a on a.id = e.cash_account_id
           left join media_files m on m.id = e.receipt_media_id
           join users u on u.id = e.requested_by
          where ($1::text is null or e.status::text = $1)
            and ($3::uuid[] is null or e.fund_component_id = any($3::uuid[]))
          order by e.expense_date desc, e.created_at desc
          limit $2`,
        [parsed.data.status ?? null, parsed.data.limit, fundIds],
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.get('/v1/finance/expense-context', { preHandler: guard }, async (request, reply) => {
    const actor = actorOf(request);
    const readAll =
      (await deps.can(actor, 'finance.read')) || (await deps.can(actor, 'finance.expense.approve'));
    const context = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const funds = await client.query(
        `select id, code, name, kind, is_restricted, is_active
           from fund_components where is_active order by code`,
      );
      const accounts = await client.query(
        `select id, code, name, type, normal_balance, is_cash, custodian_user_id,
                is_system, is_active
           from accounts where is_cash and is_active order by code`,
      );
      const settings = await client.query(
        `select default_cash_account_id, default_bank_account_id, principal_approval_threshold
           from finance_settings where school_id = $1`,
        [request.auth.schoolId],
      );
      return {
        funds: funds.rows,
        accounts: accounts.rows,
        settings: settings.rows[0] ?? {
          default_cash_account_id: null,
          default_bank_account_id: null,
          principal_approval_threshold: '1000000.00',
        },
      };
    });
    if (!readAll) {
      const allowed = [];
      for (const fund of context.funds as { id: string }[]) {
        if (
          await deps.can(actor, 'finance.expense.record', {
            type: 'fund_component',
            id: fund.id,
          })
        ) {
          allowed.push(fund);
        }
      }
      if (allowed.length === 0) {
        throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
      }
      context.funds = allowed;
    }
    return reply.send({ data: context });
  });

  app.post('/v1/finance/expenses', { preHandler: guard }, async (request, reply) => {
    const body = expenseBody.safeParse(request.body);
    if (!body.success) {
      if (!(await canRecordAnyExpense(deps, request))) {
        throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
      }
      throw new DomainError('VALIDATION_ERROR', 'Data pengeluaran tidak valid', 400);
    }
    const actor = await authorizeExpenseFund(deps.can, request, body.data.fundComponentId);
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const fund = await client.query('select 1 from fund_components where id = $1 and is_active', [
        body.data.fundComponentId,
      ]);
      if (!fund.rowCount) throw new DomainError('FUND_NOT_FOUND', 'Komponen dana tidak ada', 404);
      if (body.data.receiptMediaId) {
        const media = await client.query('select 1 from media_files where id = $1', [
          body.data.receiptMediaId,
        ]);
        if (!media.rowCount) throw new DomainError('MEDIA_NOT_FOUND', 'Bukti tidak ditemukan', 404);
      }
      const { rows } = await client.query<{ id: string }>(
        `insert into expense_requests
           (school_id, fund_component_id, title, description, category, amount, expense_date,
            receipt_media_id, requested_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [
          request.auth.schoolId,
          body.data.fundComponentId,
          body.data.title,
          body.data.description ?? null,
          body.data.category,
          body.data.amount,
          body.data.expenseDate,
          body.data.receiptMediaId ?? null,
          actor.userId,
        ],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.expense.created',
        entityType: 'expense_request',
        entityId: rows[0]!.id,
        after: { title: body.data.title, amount: body.data.amount },
        ...meta(request),
      });
      return rows[0]!;
    });
    return reply.status(201).send({ data });
  });

  app.patch('/v1/finance/expenses/:id', { preHandler: guard }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const body = expensePatch.safeParse(request.body);
    if (!params.success || !body.success) {
      if (!(await canRecordAnyExpense(deps, request))) {
        throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
      }
      throw new DomainError('VALIDATION_ERROR', 'Data pengeluaran tidak valid', 400);
    }
    const currentFundId = await authorizeExistingExpense(deps, request, params.data.id);
    const actor = actorOf(request);
    if (body.data.fundComponentId && body.data.fundComponentId !== currentFundId) {
      await authorizeExpenseFund(deps.can, request, body.data.fundComponentId);
    }
    await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const expense = await loadExpense(client, params.data.id);
      if (!expense) throw new DomainError('EXPENSE_NOT_FOUND', 'Pengeluaran tidak ada', 404);
      if (expense.status !== 'draft') {
        throw new DomainError('EXPENSE_LOCKED', 'Hanya draft yang bisa diubah', 409);
      }
      await client.query(
        `update expense_requests
            set title = coalesce($2, title),
                description = case when $3 then $4 else description end,
                category = coalesce($5, category),
                amount = coalesce($6, amount),
                expense_date = coalesce($7, expense_date),
                fund_component_id = coalesce($8, fund_component_id),
                receipt_media_id = case when $9 then $10 else receipt_media_id end
          where id = $1`,
        [
          expense.id,
          body.data.title ?? null,
          body.data.description !== undefined,
          body.data.description ?? null,
          body.data.category ?? null,
          body.data.amount ?? null,
          body.data.expenseDate ?? null,
          body.data.fundComponentId ?? null,
          body.data.receiptMediaId !== undefined,
          body.data.receiptMediaId ?? null,
        ],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.expense.updated',
        entityType: 'expense_request',
        entityId: expense.id,
        after: body.data,
        ...meta(request),
      });
    });
    return reply.send({ data: { id: params.data.id } });
  });

  app.post('/v1/finance/expenses/:id/submit', { preHandler: guard }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) {
      if (!(await canRecordAnyExpense(deps, request))) {
        throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
      }
      throw new DomainError('VALIDATION_ERROR', 'Id tidak valid', 400);
    }
    await authorizeExistingExpense(deps, request, params.data.id);
    const actor = actorOf(request);
    await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const expense = await loadExpense(client, params.data.id);
      if (!expense) throw new DomainError('EXPENSE_NOT_FOUND', 'Pengeluaran tidak ada', 404);
      if (expense.status !== 'draft') {
        throw new DomainError('EXPENSE_STATE', 'Hanya draft yang bisa diajukan', 409);
      }
      await client.query("update expense_requests set status = 'submitted' where id = $1", [
        expense.id,
      ]);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.expense.submitted',
        entityType: 'expense_request',
        entityId: expense.id,
        ...meta(request),
      });
    });
    return reply.send({ data: { id: params.data.id, status: 'submitted' } });
  });

  app.post('/v1/finance/expenses/:id/approve', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.expense.approve');
    const params = idParams.safeParse(request.params);
    if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id tidak valid', 400);
    await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const expense = await loadExpense(client, params.data.id);
      if (!expense) throw new DomainError('EXPENSE_NOT_FOUND', 'Pengeluaran tidak ada', 404);
      if (expense.status !== 'submitted') {
        throw new DomainError('EXPENSE_STATE', 'Hanya status diajukan yang bisa disetujui', 409);
      }
      await client.query(
        "update expense_requests set status = 'approved', approved_by = $2, approved_at = now() where id = $1",
        [expense.id, actor.userId],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.expense.approved',
        entityType: 'expense_request',
        entityId: expense.id,
        ...meta(request),
      });
    });
    return reply.send({ data: { id: params.data.id, status: 'approved' } });
  });

  app.post('/v1/finance/expenses/:id/reject', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.expense.approve');
    const params = idParams.safeParse(request.params);
    const body = rejectBody.safeParse(request.body);
    if (!params.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data penolakan tidak valid', 400);
    }
    await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const expense = await loadExpense(client, params.data.id);
      if (!expense) throw new DomainError('EXPENSE_NOT_FOUND', 'Pengeluaran tidak ada', 404);
      if (!['submitted', 'approved'].includes(expense.status)) {
        throw new DomainError('EXPENSE_STATE', 'Status tidak bisa ditolak', 409);
      }
      await client.query(
        "update expense_requests set status = 'rejected', description = concat_ws(' | ', description, $2) where id = $1",
        [expense.id, `Ditolak: ${body.data.reason}`],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.expense.rejected',
        entityType: 'expense_request',
        entityId: expense.id,
        after: { reason: body.data.reason },
        ...meta(request),
      });
    });
    return reply.send({ data: { id: params.data.id, status: 'rejected' } });
  });

  app.post('/v1/finance/expenses/:id/pay', { preHandler: guard }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const body = payBody.safeParse(request.body);
    if (!params.success || !body.success) {
      if (!(await canRecordAnyExpense(deps, request))) {
        throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
      }
      throw new DomainError('VALIDATION_ERROR', 'Data pembayaran pengeluaran tidak valid', 400);
    }
    await authorizeExistingExpense(deps, request, params.data.id);
    const actor = actorOf(request);
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const expense = await loadExpense(client, params.data.id);
      if (!expense) throw new DomainError('EXPENSE_NOT_FOUND', 'Pengeluaran tidak ada', 404);
      if (!['submitted', 'approved'].includes(expense.status)) {
        throw new DomainError('EXPENSE_STATE', 'Pengeluaran harus diajukan dulu', 409);
      }
      const settings = await client.query<{ principal_approval_threshold: string }>(
        'select principal_approval_threshold from finance_settings where school_id = $1',
        [request.auth.schoolId],
      );
      const threshold = Number(settings.rows[0]?.principal_approval_threshold ?? 0);
      if (Number(expense.amount) > threshold && expense.status !== 'approved') {
        throw new DomainError(
          'APPROVAL_REQUIRED',
          'Pengeluaran di atas ambang perlu persetujuan principal',
          409,
        );
      }
      const cash = await client.query<{ is_cash: boolean }>(
        'select is_cash from accounts where id = $1',
        [body.data.cashAccountId],
      );
      if (!cash.rows[0]?.is_cash) {
        throw new DomainError('NOT_CASH_ACCOUNT', 'Akun pembayar harus akun kas/bank', 400);
      }

      const fundBalance = await client.query<{ balance: string }>(
        `select coalesce(sum(l.credit - l.debit), 0) as balance
           from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where l.fund_component_id = $1`,
        [expense.fund_component_id],
      );
      if (Number(fundBalance.rows[0]?.balance ?? 0) < Number(expense.amount)) {
        throw new DomainError('INSUFFICIENT_FUND', 'Saldo komponen dana tidak cukup', 409);
      }
      const cashBalance = await client.query<{ balance: string }>(
        `select coalesce(sum(l.debit - l.credit), 0) as balance
           from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where l.account_id = $1`,
        [body.data.cashAccountId],
      );
      if (Number(cashBalance.rows[0]?.balance ?? 0) < Number(expense.amount)) {
        throw new DomainError('INSUFFICIENT_CASH', 'Saldo kas tidak cukup', 409);
      }

      const expenseAccountCode = CATEGORY_ACCOUNT[expense.category] ?? 'BEBAN_LAIN';
      const account = await client.query<{ id: string }>(
        'select id from accounts where code = $1',
        [expenseAccountCode],
      );
      if (!account.rows[0]) {
        throw new DomainError('CHART_NOT_READY', 'Akun beban belum ada', 409);
      }
      const expenseDate =
        expense.expense_date instanceof Date
          ? expense.expense_date.toISOString().slice(0, 10)
          : String(expense.expense_date).slice(0, 10);
      const period = await periodOf(client, request.auth.schoolId, `${expenseDate}T12:00:00+07:00`);
      await assertOpenPeriod(client, request.auth.schoolId, expenseDate);

      const entryId = await createPostedEntry(client, request.auth.schoolId, actor.userId, {
        entryDate: period.entry_date,
        periodKey: period.period_key,
        description: `Pengeluaran: ${expense.title}`,
        sourceType: 'expense',
        sourceId: expense.id,
        lines: [
          {
            accountId: account.rows[0].id,
            fundComponentId: expense.fund_component_id,
            debit: Number(expense.amount),
            credit: 0,
            memo: expense.title,
          },
          {
            accountId: body.data.cashAccountId,
            fundComponentId: null,
            debit: 0,
            credit: Number(expense.amount),
            memo: expense.title,
          },
        ],
      });
      await client.query(
        `update expense_requests
            set status = 'paid', cash_account_id = $2, paid_at = now(), journal_entry_id = $3
          where id = $1`,
        [expense.id, body.data.cashAccountId, entryId],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.expense.paid',
        entityType: 'expense_request',
        entityId: expense.id,
        after: { amount: Number(expense.amount), journalEntryId: entryId },
        ...meta(request),
      });
      return { id: expense.id, journalEntryId: entryId, status: 'paid' };
    });
    return reply.send({ data });
  });

  app.post('/v1/finance/expenses/:id/void', { preHandler: guard }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const body = voidBody.safeParse(request.body);
    if (!params.success || !body.success) {
      if (!(await canRecordAnyExpense(deps, request))) {
        throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
      }
      throw new DomainError('VALIDATION_ERROR', 'Data pembatalan tidak valid', 400);
    }
    await authorizeExistingExpense(deps, request, params.data.id);
    const actor = actorOf(request);
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const expense = await loadExpense(client, params.data.id);
      if (!expense) throw new DomainError('EXPENSE_NOT_FOUND', 'Pengeluaran tidak ada', 404);
      if (expense.status !== 'paid' || !expense.journal_entry_id) {
        throw new DomainError(
          'EXPENSE_NOT_PAID',
          'Hanya pengeluaran terbayar yang bisa dibatalkan',
          409,
        );
      }
      const originalPeriod = await client.query<{ status: string }>(
        `select fp.status from journal_entries e
           join fiscal_periods fp on fp.school_id = e.school_id
            and e.entry_date between fp.period_start and fp.period_end
          where e.id = $1`,
        [expense.journal_entry_id],
      );
      if (originalPeriod.rows[0]?.status !== 'open') {
        throw new DomainError('PERIOD_CLOSED', 'Periode pengeluaran sudah ditutup', 409);
      }
      const original = await client.query<{
        account_id: string;
        fund_component_id: string | null;
        debit: string;
        credit: string;
        memo: string | null;
      }>(
        `select account_id, fund_component_id, debit, credit, memo
           from journal_lines where entry_id = $1 order by line_no`,
        [expense.journal_entry_id],
      );
      const period = await periodOf(client, request.auth.schoolId, new Date().toISOString());
      await assertOpenPeriod(client, request.auth.schoolId, period.entry_date);
      const entryId = await createPostedEntry(client, request.auth.schoolId, actor.userId, {
        entryDate: period.entry_date,
        periodKey: period.period_key,
        description: `Pembatalan pengeluaran: ${expense.title} (${body.data.reason})`,
        sourceType: 'adjustment',
        sourceId: expense.id,
        reversalOf: expense.journal_entry_id,
        lines: original.rows.map((row) => ({
          accountId: row.account_id,
          fundComponentId: row.fund_component_id,
          debit: Number(row.credit),
          credit: Number(row.debit),
          memo: row.memo ?? '',
        })),
      });
      await client.query("update expense_requests set status = 'void' where id = $1", [expense.id]);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.expense.void',
        entityType: 'expense_request',
        entityId: expense.id,
        after: { reason: body.data.reason, reversalEntryId: entryId },
        ...meta(request),
      });
      return { id: expense.id, reversalEntryId: entryId };
    });
    return reply.send({ data });
  });
}
