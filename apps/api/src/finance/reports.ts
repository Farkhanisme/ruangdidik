import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';
import { buildFinanceReportXlsx } from './report-export.js';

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

const asOfQuery = z.object({
  asOf: z.string().regex(DATE).optional(),
});

const auditQuery = z.object({
  from: z.string().regex(DATE).optional(),
  to: z.string().regex(DATE).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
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

function meta(request: FastifyRequest) {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

function assertRange(from?: string, to?: string) {
  if (from && to && to < from) {
    throw new DomainError('INVALID_RANGE', 'Tanggal akhir harus setelah tanggal mulai', 400);
  }
}

export async function queryCashBook(
  client: PoolClient,
  schoolId: string,
  opts: { from?: string | undefined; to?: string | undefined; accountId?: string | undefined },
) {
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
    [schoolId, opts.from ?? '0001-01-01', opts.to ?? '9999-12-31', opts.accountId ?? null],
  );

  const rows = await client.query<{
    entry_date: string;
    entry_no: string;
    description: string;
    account_id: string;
    account_code: string;
    account_name: string;
    debit: string;
    credit: string;
    balance: string;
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
    [opts.from ?? '0001-01-01', opts.to ?? '9999-12-31', opts.accountId ?? null],
  );

  return {
    from: opts.from ?? null,
    to: opts.to ?? null,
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
}

export async function queryFundBalances(client: PoolClient, asOf?: string | undefined) {
  const { rows } = await client.query<{
    id: string;
    code: string;
    name: string;
    is_restricted: boolean;
    balance: string;
  }>(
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
    [asOf ?? '9999-12-31'],
  );
  return rows;
}

export async function queryOutstanding(client: PoolClient, classId?: string | undefined) {
  const rows = await client.query<{
    id: string;
    full_name: string;
    nisn: string | null;
    class_name: string | null;
    fund_code: string;
    fund_name: string;
    period_key: string;
    due_date: string;
    status: string;
    outstanding: string;
  }>(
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
    [classId ?? null],
  );
  const byFund = await client.query<{
    code: string;
    name: string;
    invoices: number;
    outstanding: string;
  }>(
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
    [classId ?? null],
  );
  const total = rows.rows.reduce((sum, row) => sum + Number(row.outstanding), 0);
  return { total, byFund: byFund.rows, rows: rows.rows };
}

export async function queryPayments(
  client: PoolClient,
  opts: { from?: string | undefined; to?: string | undefined; method?: string | undefined },
) {
  const { rows } = await client.query<{
    day: string;
    method: string;
    count: number;
    total: string;
  }>(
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
    [opts.from ?? null, opts.to ?? null, opts.method ?? null],
  );
  const total = rows.reduce((sum, row) => sum + Number(row.total), 0);
  const count = rows.reduce((sum, row) => sum + Number(row.count), 0);
  return { total, count, rows };
}

export async function queryLoans(client: PoolClient) {
  const { rows } = await client.query<{
    id: string;
    principal_amount: string;
    outstanding_amount: string;
    start_date: string;
    due_date: string;
    purpose: string | null;
    status: string;
    from_fund_code: string;
    from_fund_name: string;
    to_fund_code: string;
    to_fund_name: string;
    approved_by_name: string | null;
  }>(
    `select l.id, l.principal_amount, l.outstanding_amount, l.start_date, l.due_date,
            l.purpose, l.status,
            lf.code as from_fund_code, lf.name as from_fund_name,
            tf.code as to_fund_code, tf.name as to_fund_name,
            au.full_name as approved_by_name
       from internal_loans l
       join fund_components lf on lf.id = l.from_fund_id
       join fund_components tf on tf.id = l.to_fund_id
       left join users au on au.id = l.approved_by
      order by l.start_date desc, l.created_at desc`,
  );
  const cents = rows.reduce(
    (sum, row) => ({
      principal: sum.principal + Math.round(Number(row.principal_amount) * 100),
      outstanding: sum.outstanding + Math.round(Number(row.outstanding_amount) * 100),
    }),
    { principal: 0, outstanding: 0 },
  );
  return {
    totalPrincipal: cents.principal / 100,
    totalOutstanding: cents.outstanding / 100,
    rows,
  };
}

export async function queryBalanceSheet(client: PoolClient, asOf?: string | undefined) {
  const date = asOf ?? '9999-12-31';
  const assets = await client.query<{ id: string; code: string; name: string; balance: string }>(
    `select a.id, a.code, a.name, coalesce(b.balance, 0) as balance
       from accounts a
       left join (
         select l.account_id, sum(l.debit - l.credit) as balance
           from journal_lines l
           join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where e.entry_date <= $1
          group by l.account_id
       ) b on b.account_id = a.id
      where a.is_cash
      order by a.code`,
    [date],
  );
  const liabilities = await client.query<{
    id: string;
    code: string;
    name: string;
    balance: string;
  }>(
    `select a.id, a.code, a.name, coalesce(b.balance, 0) as balance
       from accounts a
       left join (
         select l.account_id, sum(l.credit - l.debit) as balance
           from journal_lines l
           join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where e.entry_date <= $1
          group by l.account_id
       ) b on b.account_id = a.id
      where a.type = 'liability'
      order by a.code`,
    [date],
  );
  const funds = await client.query<{ id: string; code: string; name: string; balance: string }>(
    `select f.id, f.code, f.name, coalesce(b.balance, 0) as balance
       from fund_components f
       left join (
         select l.fund_component_id, sum(l.credit - l.debit) as balance
           from journal_lines l
           join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where e.entry_date <= $1 and l.fund_component_id is not null
          group by l.fund_component_id
       ) b on b.fund_component_id = f.id
      order by f.code`,
    [date],
  );
  const toCents = (value: string | number) => Math.round(Number(value) * 100);
  const assetRows = assets.rows.map((row) => ({ ...row, balance: Number(row.balance) }));
  const liabilityRows = liabilities.rows.map((row) => ({ ...row, balance: Number(row.balance) }));
  const fundRows = funds.rows.map((row) => ({ ...row, balance: Number(row.balance) }));
  const assetCents = assetRows.reduce((sum, row) => sum + toCents(row.balance), 0);
  const liabilityCents = liabilityRows.reduce((sum, row) => sum + toCents(row.balance), 0);
  const equityCents = fundRows.reduce((sum, row) => sum + toCents(row.balance), 0);
  const differenceCents = assetCents - liabilityCents - equityCents;
  return {
    asOf: asOf ?? null,
    assets: { total: assetCents / 100, accounts: assetRows },
    liabilities: { total: liabilityCents / 100, accounts: liabilityRows },
    equity: { total: equityCents / 100, funds: fundRows },
    balanced: differenceCents === 0,
    difference: differenceCents / 100,
  };
}

export async function queryAuditTrail(
  client: PoolClient,
  opts: { from?: string | undefined; to?: string | undefined; limit: number },
) {
  const { rows } = await client.query<{
    id: string;
    created_at: string;
    action: string;
    entity_type: string;
    entity_id: string | null;
    actor_name: string | null;
    ip: string | null;
    user_agent: string | null;
    before: unknown;
    after: unknown;
  }>(
    `select al.id::text, al.created_at, al.action, al.entity_type, al.entity_id,
            u.full_name as actor_name, al.ip::text, al.user_agent, al.before, al.after
       from audit_logs al
       left join users u on u.id = al.actor_user_id
      where al.action like 'finance.%'
        and (($1::date is null) or al.created_at >= $1::date)
        and (($2::date is null) or al.created_at < ($2::date + interval '1 day'))
      order by al.created_at desc, al.id desc
      limit $3`,
    [opts.from ?? null, opts.to ?? null, opts.limit],
  );
  return rows;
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
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Rentang laporan tidak valid', 400);
    }
    assertRange(parsed.data.from, parsed.data.to);
    const data = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      queryCashBook(client, request.auth.schoolId, parsed.data),
    );
    return reply.send({ data });
  });

  app.get('/v1/finance/reports/fund-balances', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const parsed = asOfQuery.safeParse(request.query);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Tanggal tidak valid', 400);
    const rows = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      queryFundBalances(client, parsed.data.asOf),
    );
    return reply.send({ data: rows });
  });

  app.get('/v1/finance/reports/outstanding', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const parsed = outstandingQuery.safeParse(request.query);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Parameter tidak valid', 400);
    const data = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      queryOutstanding(client, parsed.data.classId),
    );
    return reply.send({ data });
  });

  app.get('/v1/finance/reports/payments', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const parsed = paymentsQuery.safeParse(request.query);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Parameter tidak valid', 400);
    assertRange(parsed.data.from, parsed.data.to);
    const data = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      queryPayments(client, parsed.data),
    );
    return reply.send({ data });
  });

  app.get('/v1/finance/reports/loans', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const data = await withTenant(deps.pool, request.auth.schoolId, (client) => queryLoans(client));
    return reply.send({ data });
  });

  app.get('/v1/finance/reports/balance-sheet', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const parsed = asOfQuery.safeParse(request.query);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Tanggal tidak valid', 400);
    const data = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      queryBalanceSheet(client, parsed.data.asOf),
    );
    return reply.send({ data });
  });

  app.get('/v1/finance/reports/audit-trail', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.report.read');
    const parsed = auditQuery.safeParse(request.query);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Parameter tidak valid', 400);
    assertRange(parsed.data.from, parsed.data.to);
    const rows = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      queryAuditTrail(client, parsed.data),
    );
    return reply.send({ data: rows });
  });

  app.get('/v1/finance/reports/export', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.report.read');
    const parsed = z
      .object({ from: z.string().regex(DATE).optional(), to: z.string().regex(DATE).optional() })
      .safeParse(request.query);
    if (!parsed.success) throw new DomainError('VALIDATION_ERROR', 'Parameter tidak valid', 400);
    assertRange(parsed.data.from, parsed.data.to);
    const { from, to } = parsed.data;

    const buffer = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const cashBook = await queryCashBook(client, request.auth.schoolId, { from, to });
      const funds = await queryFundBalances(client, to);
      const outstanding = await queryOutstanding(client);
      const payments = await queryPayments(client, { from, to });
      const loans = await queryLoans(client);
      const balanceSheet = await queryBalanceSheet(client, to);
      const auditTrail = await queryAuditTrail(client, { from, to, limit: 500 });
      const book = await buildFinanceReportXlsx({
        from: from ?? null,
        to: to ?? null,
        cashBook,
        funds,
        outstanding,
        payments,
        loans,
        balanceSheet,
        auditTrail,
      });
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.reports.exported',
        entityType: 'finance',
        after: { from: from ?? null, to: to ?? null },
        ...meta(request),
      });
      return book;
    });

    return reply
      .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header(
        'content-disposition',
        `attachment; filename="laporan-keuangan-${from ?? 'awal'}-${to ?? 'akhir'}.xlsx"`,
      )
      .send(buffer);
  });
}
