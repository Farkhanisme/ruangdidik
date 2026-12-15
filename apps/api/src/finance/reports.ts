import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const rangeQuery = z.object({
  from: z.string().regex(DATE).optional(),
  to: z.string().regex(DATE).optional(),
  accountId: z.string().regex(UUID).optional(),
});

const outstandingQuery = z.object({
  classId: z.string().regex(UUID).optional(),
});

const paymentsQuery = z.object({
  from: z.string().regex(DATE).optional(),
  to: z.string().regex(DATE).optional(),
  method: z.enum(['cash', 'transfer', 'other']).optional(),
});

export interface ReportDeps {
  pool: Pool;
  secret: string;
  can: Can;
}

async function authorize(can: Can, request: FastifyRequest, permission: string) {
  const actor = { schoolId: request.auth.schoolId, userId: request.auth.userId };
  if (!(await can(actor, permission))) {
    throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
  }
  return actor;
}

export function registerReportRoutes(app: FastifyInstance, deps: ReportDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/finance/reports/summary', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const cash = await client.query<{ balance: string }>(
        `select coalesce(sum(l.debit - l.credit), 0) as balance
           from journal_lines l
           join journal_entries e on e.id = l.entry_id and e.status = 'posted'
           join accounts a on a.id = l.account_id
          where a.is_cash`,
      );
      const funds = await client.query(
        `select f.code, f.name,
                coalesce(sum(case when e.id is not null then l.credit - l.debit else 0 end), 0) as balance
           from fund_components f
           left join journal_lines l on l.fund_component_id = f.id
           left join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where f.is_active
          group by f.code, f.name
          order by f.code`,
      );
      const outstanding = await client.query<{ total: string; count: string }>(
        `select coalesce(sum(i.amount - i.discount_amount - coalesce(pa.paid, 0)), 0) as total,
                count(*)::text as count
           from invoices i
           left join lateral (
             select sum(amount) as paid from payment_allocations pa where pa.invoice_id = i.id
           ) pa on true
          where i.status in ('open', 'partial', 'overdue')
            and (i.amount - i.discount_amount - coalesce(pa.paid, 0)) > 0`,
      );
      const monthPayments = await client.query<{ total: string; count: string }>(
        `select coalesce(sum(p.amount), 0) as total, count(*)::text as count
           from payments p join schools s on s.id = p.school_id
          where p.status = 'posted'
            and p.paid_at >= date_trunc('month', now() at time zone s.timezone)
            and p.paid_at < date_trunc('month', now() at time zone s.timezone) + interval '1 month'`,
      );
      return {
        cash: Number(cash.rows[0]?.balance ?? 0),
        funds: funds.rows.map((row) => ({ ...row, balance: Number(row.balance) })),
        outstanding: {
          total: Number(outstanding.rows[0]?.total ?? 0),
          count: Number(outstanding.rows[0]?.count ?? 0),
        },
        paymentsMonth: {
          total: Number(monthPayments.rows[0]?.total ?? 0),
          count: Number(monthPayments.rows[0]?.count ?? 0),
        },
      };
    });
    return reply.send({ data });
  });

  app.get('/v1/finance/reports/cash-book', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const parsed = rangeQuery.safeParse(request.query);
    if (!parsed.success)
      throw new DomainError('VALIDATION_ERROR', 'Rentang laporan tidak valid', 400);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const accounts = await client.query<{
        id: string;
        code: string;
        name: string;
        opening: string;
        debit: string;
        credit: string;
      }>(
        `select a.id, a.code, a.name,
                coalesce(sum(case when e.entry_date < $2 then l.debit - l.credit else 0 end), 0) as opening,
                coalesce(sum(case when e.entry_date between $2 and $3 then l.debit else 0 end), 0) as debit,
                coalesce(sum(case when e.entry_date between $2 and $3 then l.credit else 0 end), 0) as credit
           from accounts a
           left join journal_lines l on l.account_id = a.id
           left join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where a.is_cash and a.school_id = $1 and ($4::uuid is null or a.id = $4)
          group by a.id, a.code, a.name
          order by a.code`,
        [
          request.auth.schoolId,
          parsed.data.from ?? '0001-01-01',
          parsed.data.to ?? '9999-12-31',
          parsed.data.accountId ?? null,
        ],
      );

      const rows = await client.query<{
        account_id: string;
        balance: string;
        [key: string]: unknown;
      }>(
        `select e.entry_date, e.entry_no, e.description, a.id as account_id,
                a.code as account_code, a.name as account_name, l.debit, l.credit,
                sum(l.debit - l.credit) over (
                  partition by l.account_id order by e.entry_date, e.entry_no, l.line_no
                ) as balance
           from journal_lines l
           join journal_entries e on e.id = l.entry_id and e.status = 'posted'
           join accounts a on a.id = l.account_id
          where a.is_cash
            and e.entry_date between $1 and $2
            and ($3::uuid is null or a.id = $3)
          order by e.entry_date, e.entry_no, l.line_no`,
        [
          parsed.data.from ?? '0001-01-01',
          parsed.data.to ?? '9999-12-31',
          parsed.data.accountId ?? null,
        ],
      );

      return {
        from: parsed.data.from ?? null,
        to: parsed.data.to ?? null,
        accounts: accounts.rows.map((row) => ({
          ...row,
          balance: Number(row.opening) + Number(row.debit) - Number(row.credit),
        })),
        rows: rows.rows.map((row) => {
          const opening = accounts.rows.find((account) => account.id === row.account_id);
          return {
            ...row,
            balance: Number(row.balance) + Number(opening?.opening ?? 0),
          };
        }),
      };
    });
    return reply.send({ data });
  });

  app.get('/v1/finance/reports/fund-balances', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const asOf = z.object({ asOf: z.string().regex(DATE).optional() }).safeParse(request.query);
    if (!asOf.success) throw new DomainError('VALIDATION_ERROR', 'Tanggal tidak valid', 400);

    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select f.id, f.code, f.name, f.is_restricted,
                coalesce(b.balance, 0) as balance
           from fund_components f
           left join (
             select l.fund_component_id, sum(l.credit - l.debit) as balance
               from journal_lines l
               join journal_entries e on e.id = l.entry_id
              where e.status = 'posted' and e.entry_date <= $1
              group by l.fund_component_id
           ) b on b.fund_component_id = f.id
          where f.is_active
          order by f.code`,
        [asOf.data.asOf ?? '9999-12-31'],
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.get('/v1/finance/reports/outstanding', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const parsed = outstandingQuery.safeParse(request.query);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Parameter tidak valid', 400);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const rows = await client.query(
        `select i.id, st.full_name, st.nisn, c.name as class_name,
                f.code as fund_code, f.name as fund_name, i.period_key, i.due_date, i.status,
                (i.amount - i.discount_amount - coalesce(pa.paid, 0)) as outstanding
           from invoices i
           join students st on st.id = i.student_id
           join fund_components f on f.id = i.fund_component_id
           left join lateral (
             select c.id, c.name from student_enrollments en
               join classes c on c.id = en.class_id
              where en.student_id = i.student_id and en.status = 'active'
              order by en.enrolled_at desc limit 1
           ) c on true
           left join lateral (
             select sum(amount) as paid from payment_allocations pa where pa.invoice_id = i.id
           ) pa on true
          where i.status in ('open', 'partial', 'overdue')
            and (i.amount - i.discount_amount - coalesce(pa.paid, 0)) > 0
            and ($1::uuid is null or c.id = $1)
          order by i.due_date, st.full_name`,
        [parsed.data.classId ?? null],
      );
      const byFund = await client.query(
        `select f.code, f.name, count(*)::int as invoices,
                coalesce(sum(i.amount - i.discount_amount - coalesce(pa.paid, 0)), 0) as outstanding
           from invoices i
           join fund_components f on f.id = i.fund_component_id
           left join lateral (
             select sum(amount) as paid from payment_allocations pa where pa.invoice_id = i.id
           ) pa on true
          where i.status in ('open', 'partial', 'overdue')
            and (i.amount - i.discount_amount - coalesce(pa.paid, 0)) > 0
            and ($1::uuid is null or exists (
              select 1 from student_enrollments en
               where en.student_id = i.student_id and en.class_id = $1 and en.status = 'active'
            ))
          group by f.code, f.name
          order by f.code`,
        [parsed.data.classId ?? null],
      );
      const total = rows.rows.reduce((sum, row) => sum + Number(row.outstanding), 0);
      return { total, byFund: byFund.rows, rows: rows.rows };
    });
    return reply.send({ data });
  });

  app.get('/v1/finance/reports/payments', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const parsed = paymentsQuery.safeParse(request.query);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Parameter tidak valid', 400);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select (p.paid_at at time zone coalesce(sc.timezone, 'Asia/Jakarta'))::date as day,
                p.method, count(*)::int as count, coalesce(sum(p.amount), 0) as total
           from payments p
           join schools sc on sc.id = p.school_id
          where p.status = 'posted'
            and (($1::date is null) or p.paid_at >= $1::date)
            and (($2::date is null) or p.paid_at < ($2::date + interval '1 day'))
            and ($3::text is null or p.method::text = $3)
          group by 1, 2
          order by 1 desc, 2`,
        [parsed.data.from ?? null, parsed.data.to ?? null, parsed.data.method ?? null],
      );
      const total = rows.reduce((sum, row) => sum + Number(row.total), 0);
      const count = rows.reduce((sum, row) => sum + Number(row.count), 0);
      return { total, count, rows };
    });
    return reply.send({ data });
  });
}
