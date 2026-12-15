import { randomUUID } from 'node:crypto';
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

const transferBody = z.object({
  fundComponentId: z.string().regex(UUID),
  fromCashAccountId: z.string().regex(UUID),
  toCashAccountId: z.string().regex(UUID),
  amount: z.number().int().positive(),
  transferredAt: z.string().datetime({ offset: true }),
  receivedByUserId: z.string().regex(UUID),
  note: z.string().max(300).optional(),
});

export interface CustodyDeps {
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

export function registerCustodyRoutes(app: FastifyInstance, deps: CustodyDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/finance/custody-transfers', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select ct.id, ct.transferred_at, ct.amount, ct.status,
                f.code as fund_code, f.name as fund_name,
                fa.name as from_account, ta.name as to_account,
                u.full_name as received_by, ct.journal_entry_id
           from custody_transfers ct
           join fund_components f on f.id = ct.fund_component_id
           join accounts fa on fa.id = ct.from_cash_account_id
           join accounts ta on ta.id = ct.to_cash_account_id
           join users u on u.id = ct.received_by_user_id
          order by ct.transferred_at desc`,
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.post('/v1/finance/custody-transfers', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const body = transferBody.safeParse(request.body);
    if (!body.success)
      throw new DomainError('VALIDATION_ERROR', 'Data serah-terima tidak valid', 400);
    if (body.data.fromCashAccountId === body.data.toCashAccountId) {
      throw new DomainError('SAME_ACCOUNT', 'Akun sumber dan tujuan harus berbeda', 400);
    }

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const fund = await client.query('select 1 from fund_components where id = $1 and is_active', [
        body.data.fundComponentId,
      ]);
      if (!fund.rowCount) throw new DomainError('FUND_NOT_FOUND', 'Komponen dana tidak ada', 404);
      const accounts = await client.query<{ id: string; is_cash: boolean }>(
        'select id, is_cash from accounts where id = any($1::uuid[])',
        [[body.data.fromCashAccountId, body.data.toCashAccountId]],
      );
      if (accounts.rowCount !== 2 || accounts.rows.some((row) => !row.is_cash)) {
        throw new DomainError('NOT_CASH_ACCOUNT', 'Kedua akun harus akun kas/bank', 400);
      }
      const receiver = await client.query(
        "select 1 from users where id = $1 and status = 'active'",
        [body.data.receivedByUserId],
      );
      if (!receiver.rowCount) {
        throw new DomainError('USER_NOT_FOUND', 'Penerima tidak aktif', 404);
      }

      const balance = await client.query<{ balance: string }>(
        `select coalesce(sum(l.debit - l.credit), 0) as balance
           from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          where l.account_id = $1`,
        [body.data.fromCashAccountId],
      );
      if (Number(balance.rows[0]?.balance ?? 0) < body.data.amount) {
        throw new DomainError('INSUFFICIENT_CASH', 'Saldo kas sumber tidak cukup', 409);
      }

      const period = await periodOf(client, request.auth.schoolId, body.data.transferredAt);
      await assertOpenPeriod(client, request.auth.schoolId, period.entry_date);
      const transferId = randomUUID();
      const entryId = await createPostedEntry(client, request.auth.schoolId, actor.userId, {
        entryDate: period.entry_date,
        periodKey: period.period_key,
        description: `Serah-terima kas ${body.data.note ?? ''}`.trim(),
        sourceType: 'transfer',
        sourceId: transferId,
        lines: [
          {
            accountId: body.data.toCashAccountId,
            fundComponentId: null,
            debit: body.data.amount,
            credit: 0,
            memo: 'Kas diterima',
          },
          {
            accountId: body.data.fromCashAccountId,
            fundComponentId: null,
            debit: 0,
            credit: body.data.amount,
            memo: 'Kas diserahkan',
          },
        ],
      });
      await client.query(
        `insert into custody_transfers
           (id, school_id, fund_component_id, from_cash_account_id, to_cash_account_id,
            amount, transferred_at, received_by_user_id, journal_entry_id, status)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'posted')`,
        [
          transferId,
          request.auth.schoolId,
          body.data.fundComponentId,
          body.data.fromCashAccountId,
          body.data.toCashAccountId,
          body.data.amount,
          body.data.transferredAt,
          body.data.receivedByUserId,
          entryId,
        ],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.custody.transferred',
        entityType: 'custody_transfer',
        entityId: transferId,
        after: { amount: body.data.amount, fundComponentId: body.data.fundComponentId },
        ...meta(request),
      });
      return { id: transferId, journalEntryId: entryId };
    });
    return reply.status(201).send({ data });
  });

  app.get('/v1/finance/custody-balances', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows: funds } = await client.query<{
        id: string;
        code: string;
        name: string;
        balance: string;
      }>(
        `select f.id, f.code, f.name, coalesce(b.balance, 0) as balance
           from fund_components f
           left join (
             select l.fund_component_id, sum(l.credit - l.debit) as balance
               from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
              group by l.fund_component_id
           ) b on b.fund_component_id = f.id
          where f.is_active order by f.code`,
      );
      const { rows: transfers } = await client.query<{
        fund_component_id: string;
        from_custodian: string;
        to_custodian: string;
        amount: string;
      }>(
        `select ct.fund_component_id, fa.custodian_user_id as from_custodian,
                ta.custodian_user_id as to_custodian, sum(ct.amount) as amount
           from custody_transfers ct
           join accounts fa on fa.id = ct.from_cash_account_id
           join accounts ta on ta.id = ct.to_cash_account_id
          where ct.status = 'posted'
          group by 1, 2, 3`,
      );
      const { rows: tu } = await client.query<{ custodian_user_id: string }>(
        "select custodian_user_id from accounts where code = 'KAS_TU'",
      );
      const { rows: users } = await client.query<{ id: string; full_name: string }>(
        'select id, full_name from users',
      );
      const nameOf = new Map(users.map((user) => [user.id, user.full_name]));
      const tuCustodian = tu[0]?.custodian_user_id ?? null;

      const balances = new Map<string, Map<string, number>>();
      for (const fund of funds) {
        const map = new Map<string, number>();
        if (tuCustodian) map.set(tuCustodian, Number(fund.balance));
        balances.set(fund.id, map);
      }
      for (const transfer of transfers) {
        const map = balances.get(transfer.fund_component_id);
        if (!map) continue;
        map.set(
          transfer.from_custodian,
          (map.get(transfer.from_custodian) ?? 0) - Number(transfer.amount),
        );
        map.set(
          transfer.to_custodian,
          (map.get(transfer.to_custodian) ?? 0) + Number(transfer.amount),
        );
      }

      return funds.flatMap((fund) =>
        [...balances.get(fund.id)!.entries()].map(([custodian, balance]) => ({
          fundCode: fund.code,
          fundName: fund.name,
          custodianUserId: custodian,
          custodianName: nameOf.get(custodian) ?? custodian,
          balance,
        })),
      );
    });
    return reply.send({ data: rows });
  });
}
