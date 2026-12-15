import type { FastifyInstance } from 'fastify';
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
const idParams = z.object({ id: z.string().regex(UUID) });

const loanBody = z.object({
  fromFundId: z.string().regex(UUID),
  toFundId: z.string().regex(UUID),
  principalAmount: z.number().int().positive(),
  startDate: z.string().regex(DATE),
  dueDate: z.string().regex(DATE),
  purpose: z.string().max(500).optional(),
  installments: z
    .array(z.object({ dueDate: z.string().regex(DATE), amount: z.number().int().positive() }))
    .max(36)
    .optional(),
});

const repayBody = z.object({
  amount: z.number().int().positive(),
  paidAt: z.string().datetime({ offset: true }).optional(),
});

export interface LoanDeps {
  pool: Pool;
  secret: string;
  can: Can;
}

async function assertOpenPeriod(client: PoolClient, schoolId: string, date: string): Promise<void> {
  const { rows } = await client.query<{ status: string }>(
    `select status from fiscal_periods
      where school_id = $1 and $2::date between period_start and period_end`,
    [schoolId, date],
  );
  if (!rows[0]) throw new DomainError('PERIOD_NOT_FOUND', 'Periode fiskal belum ada', 409);
  if (rows[0].status !== 'open') {
    throw new DomainError('PERIOD_CLOSED', 'Periode fiskal sudah ditutup', 409);
  }
}

async function fundAccount(client: PoolClient, code: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>('select id from accounts where code = $1', [
    code,
  ]);
  if (!rows[0]) throw new DomainError('CHART_NOT_READY', 'Akun ekuitas belum ada', 409);
  return rows[0].id;
}

export function registerLoanRoutes(app: FastifyInstance, deps: LoanDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/finance/loans', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select l.id, l.principal_amount, l.outstanding_amount, l.start_date, l.due_date,
                l.purpose, l.status, l.disbursement_entry_id,
                lf.code as from_fund_code, lf.name as from_fund_name,
                tf.code as to_fund_code, tf.name as to_fund_name,
                au.full_name as approved_by_name,
                (select count(*)::int from loan_installments li where li.loan_id = l.id) as installments
           from internal_loans l
           join fund_components lf on lf.id = l.from_fund_id
           join fund_components tf on tf.id = l.to_fund_id
           left join users au on au.id = l.approved_by
          order by l.start_date desc, l.created_at desc`,
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.post('/v1/finance/loans', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const body = loanBody.safeParse(request.body);
    if (!body.success) throw new DomainError('VALIDATION_ERROR', 'Data pinjaman tidak valid', 400);
    if (body.data.fromFundId === body.data.toFundId) {
      throw new DomainError('SAME_FUND', 'Komponen pemberi dan penerima harus berbeda', 400);
    }
    if (body.data.dueDate <= body.data.startDate) {
      throw new DomainError('INVALID_RANGE', 'Jatuh tempo harus setelah mulai', 400);
    }
    if (body.data.installments) {
      const total = body.data.installments.reduce((sum, row) => sum + row.amount, 0);
      if (total !== body.data.principalAmount) {
        throw new DomainError(
          'INSTALLMENT_MISMATCH',
          'Total angsuran harus sama dengan pokok',
          400,
        );
      }
    }

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const funds = await client.query(
        'select id from fund_components where id = any($1::uuid[]) and is_active',
        [[body.data.fromFundId, body.data.toFundId]],
      );
      if (funds.rowCount !== 2) throw new DomainError('FUND_NOT_FOUND', 'Komponen tidak ada', 404);
      const { rows } = await client.query<{ id: string }>(
        `insert into internal_loans
           (school_id, from_fund_id, to_fund_id, principal_amount, outstanding_amount,
            start_date, due_date, purpose)
         values ($1, $2, $3, $4, $4, $5, $6, $7) returning id`,
        [
          request.auth.schoolId,
          body.data.fromFundId,
          body.data.toFundId,
          body.data.principalAmount,
          body.data.startDate,
          body.data.dueDate,
          body.data.purpose ?? null,
        ],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.loan.proposed',
        entityType: 'internal_loan',
        entityId: rows[0]!.id,
        after: { principal: body.data.principalAmount },
        ...meta(request),
      });
      return rows[0]!;
    });
    return reply.status(201).send({ data });
  });

  app.post('/v1/finance/loans/:id/approve', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.expense.approve');
    const params = idParams.safeParse(request.params);
    if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id tidak valid', 400);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{
        id: string;
        from_fund_id: string;
        to_fund_id: string;
        principal_amount: string;
        start_date: string | Date;
        due_date: string | Date;
        status: string;
        purpose: string | null;
      }>(
        `select id, from_fund_id, to_fund_id, principal_amount, start_date, due_date, status, purpose
           from internal_loans where id = $1 for update`,
        [params.data.id],
      );
      const loan = rows[0];
      if (!loan) throw new DomainError('LOAN_NOT_FOUND', 'Pinjaman tidak ada', 404);
      if (loan.status !== 'proposed') {
        throw new DomainError('LOAN_STATE', 'Pinjaman tidak dalam status diajukan', 409);
      }
      const startDate =
        loan.start_date instanceof Date
          ? loan.start_date.toISOString().slice(0, 10)
          : String(loan.start_date).slice(0, 10);
      const dueDate =
        loan.due_date instanceof Date
          ? loan.due_date.toISOString().slice(0, 10)
          : String(loan.due_date).slice(0, 10);

      const balance = await client.query<{ balance: string }>(
        `select coalesce(sum(l.credit - l.debit), 0) as balance
           from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where l.fund_component_id = $1`,
        [loan.from_fund_id],
      );
      if (Number(balance.rows[0]?.balance ?? 0) < Number(loan.principal_amount)) {
        throw new DomainError('INSUFFICIENT_FUND', 'Saldo dana pemberi tidak cukup', 409);
      }

      const equity = await fundAccount(client, 'EKUITAS_DANA');
      const period = await periodOf(client, request.auth.schoolId, `${startDate}T12:00:00+07:00`);
      await assertOpenPeriod(client, request.auth.schoolId, period.entry_date);
      const entryId = await createPostedEntry(client, request.auth.schoolId, actor.userId, {
        entryDate: period.entry_date,
        periodKey: period.period_key,
        description: `Pencairan pinjaman antar-dana${loan.purpose ? `: ${loan.purpose}` : ''}`,
        sourceType: 'loan',
        sourceId: loan.id,
        lines: [
          {
            accountId: equity,
            fundComponentId: loan.from_fund_id,
            debit: Number(loan.principal_amount),
            credit: 0,
            memo: 'Dana dipinjamkan',
          },
          {
            accountId: equity,
            fundComponentId: loan.to_fund_id,
            debit: 0,
            credit: Number(loan.principal_amount),
            memo: 'Dana pinjaman diterima',
          },
        ],
      });
      await client.query(
        `update internal_loans
            set status = 'active', approved_by = $2, disbursement_entry_id = $3
          where id = $1`,
        [loan.id, actor.userId, entryId],
      );
      await client.query(
        `insert into loan_installments (school_id, loan_id, due_date, amount)
         values ($1, $2, $3, $4)`,
        [request.auth.schoolId, loan.id, dueDate, loan.principal_amount],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.loan.approved',
        entityType: 'internal_loan',
        entityId: loan.id,
        after: { journalEntryId: entryId },
        ...meta(request),
      });
      return { id: loan.id, status: 'active', journalEntryId: entryId };
    });
    return reply.send({ data });
  });

  app.post('/v1/finance/loans/:id/repay', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const params = idParams.safeParse(request.params);
    const body = repayBody.safeParse(request.body);
    if (!params.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data pembayaran pinjaman tidak valid', 400);
    }

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{
        id: string;
        from_fund_id: string;
        to_fund_id: string;
        outstanding_amount: string;
        status: string;
      }>(
        `select id, from_fund_id, to_fund_id, outstanding_amount, status
           from internal_loans where id = $1 for update`,
        [params.data.id],
      );
      const loan = rows[0];
      if (!loan) throw new DomainError('LOAN_NOT_FOUND', 'Pinjaman tidak ada', 404);
      if (loan.status !== 'active') {
        throw new DomainError('LOAN_STATE', 'Pinjaman tidak aktif', 409);
      }
      if (body.data.amount > Number(loan.outstanding_amount)) {
        throw new DomainError('LOAN_OVERPAY', 'Pembayaran melebihi sisa pinjaman', 400);
      }

      const equity = await fundAccount(client, 'EKUITAS_DANA');
      const paidAt = body.data.paidAt ?? new Date().toISOString();
      const period = await periodOf(client, request.auth.schoolId, paidAt);
      await assertOpenPeriod(client, request.auth.schoolId, period.entry_date);
      const entryId = await createPostedEntry(client, request.auth.schoolId, actor.userId, {
        entryDate: period.entry_date,
        periodKey: period.period_key,
        description: 'Angsuran pinjaman antar-dana',
        sourceType: 'loan_repayment',
        sourceId: loan.id,
        lines: [
          {
            accountId: equity,
            fundComponentId: loan.to_fund_id,
            debit: body.data.amount,
            credit: 0,
            memo: 'Angsuran pinjaman dibayar',
          },
          {
            accountId: equity,
            fundComponentId: loan.from_fund_id,
            debit: 0,
            credit: body.data.amount,
            memo: 'Angsuran pinjaman diterima',
          },
        ],
      });

      const remaining = Number(loan.outstanding_amount) - body.data.amount;
      await client.query(
        `update internal_loans
            set outstanding_amount = $2::numeric,
                status = case when $2::numeric = 0 then 'paid'::loan_status else status end
          where id = $1`,
        [loan.id, remaining],
      );

      let toApply = body.data.amount;
      const installments = await client.query<{
        id: string;
        amount: string;
        paid_amount: string;
      }>(
        `select id, amount, paid_amount from loan_installments
          where loan_id = $1 and paid_amount < amount order by due_date, id`,
        [loan.id],
      );
      for (const installment of installments.rows) {
        if (toApply <= 0) break;
        const unpaid = Number(installment.amount) - Number(installment.paid_amount);
        const apply = Math.min(unpaid, toApply);
        await client.query(
          `update loan_installments
              set paid_amount = paid_amount + $2,
                  paid_at = case when paid_amount + $2 >= amount then now() else paid_at end,
                  journal_entry_id = $3
            where id = $1`,
          [installment.id, apply, entryId],
        );
        toApply -= apply;
      }

      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.loan.repaid',
        entityType: 'internal_loan',
        entityId: loan.id,
        after: { amount: body.data.amount, outstanding: remaining },
        ...meta(request),
      });
      return {
        id: loan.id,
        outstanding: remaining,
        journalEntryId: entryId,
        status: remaining === 0 ? 'paid' : 'active',
      };
    });
    return reply.send({ data });
  });
}
