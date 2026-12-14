import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { clientIp } from '../app.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';
import { setupFinance } from './setup.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z0-9_]{2,30}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const accountBody = z
  .object({
    code: z.string().regex(CODE),
    name: z.string().min(1).max(100),
    type: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
    normalBalance: z.enum(['debit', 'credit']),
    isCash: z.boolean().default(false),
    custodianUserId: z.string().regex(UUID).optional(),
  })
  .refine((value) => !value.isCash || Boolean(value.custodianUserId), {
    message: 'Akun kas wajib punya kustodian',
  });

const accountPatch = z.object({
  name: z.string().min(1).max(100).optional(),
  isActive: z.boolean().optional(),
  custodianUserId: z.string().regex(UUID).nullable().optional(),
});

const fundBody = z.object({
  code: z.string().regex(CODE),
  name: z.string().min(1).max(100),
  kind: z.enum(['tuition', 'development', 'exam', 'other_income', 'operational']),
  isRestricted: z.boolean().default(true),
  defaultCustodianUserId: z.string().regex(UUID).optional(),
});

const fundPatch = z.object({
  name: z.string().min(1).max(100).optional(),
  isActive: z.boolean().optional(),
  isRestricted: z.boolean().optional(),
  defaultCustodianUserId: z.string().regex(UUID).nullable().optional(),
});

const settingsPatch = z.object({
  defaultCashAccountId: z.string().regex(UUID).nullable().optional(),
  defaultBankAccountId: z.string().regex(UUID).nullable().optional(),
  principalApprovalThreshold: z.number().int().min(0).optional(),
});

const periodBody = z.object({
  periodStart: z.string().regex(DATE),
  periodEnd: z.string().regex(DATE),
});

const idParams = z.object({ id: z.string().regex(UUID) });

export interface FinanceDeps {
  pool: Pool;
  secret: string;
  can: Can;
}

function meta(request: FastifyRequest) {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

async function authorize(can: Can, request: FastifyRequest, permission: string) {
  const actor = { schoolId: request.auth.schoolId, userId: request.auth.userId };
  if (!(await can(actor, permission))) {
    throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
  }
  return actor;
}

function dbError(error: unknown): never {
  const code = (error as { code?: string }).code;
  if (code === '23505') throw new DomainError('DUPLICATE', 'Kode sudah dipakai', 409);
  if (code === '23503') throw new DomainError('IN_USE', 'Data masih dipakai transaksi', 409);
  if (code === '23514') throw new DomainError('VALIDATION_ERROR', 'Nilai tidak valid', 400);
  throw error;
}

export function registerFinanceRoutes(app: FastifyInstance, deps: FinanceDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.post('/v1/finance/setup', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const result = await setupFinance(deps.pool, request.auth.schoolId, actor.userId);
    await withTenant(deps.pool, request.auth.schoolId, (client) =>
      writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.setup',
        entityType: 'finance',
        entityId: result.periodId,
        after: { accounts: result.accounts, funds: result.funds },
        ...meta(request),
      }),
    );
    return reply.send({ data: result });
  });

  app.get('/v1/finance/accounts', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select id, code, name, type, normal_balance, is_cash, custodian_user_id,
                is_system, is_active
           from accounts order by code`,
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.post('/v1/finance/accounts', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const body = accountBody.safeParse(request.body);
    if (!body.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        body.error.issues[0]?.message ?? 'Data akun tidak valid',
        400,
      );
    }
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client
        .query<{ id: string }>(
          `insert into accounts
             (school_id, code, name, type, normal_balance, is_cash, custodian_user_id)
           values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [
            request.auth.schoolId,
            body.data.code,
            body.data.name,
            body.data.type,
            body.data.normalBalance,
            body.data.isCash,
            body.data.custodianUserId ?? null,
          ],
        )
        .catch(dbError);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.account.created',
        entityType: 'account',
        entityId: rows[0]!.id,
        after: { code: body.data.code },
        ...meta(request),
      });
      return rows[0]!;
    });
    return reply.status(201).send({ data });
  });

  app.patch('/v1/finance/accounts/:id', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const params = idParams.safeParse(request.params);
    const body = accountPatch.safeParse(request.body);
    if (!params.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data akun tidak valid', 400);
    }
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rowCount } = await client
        .query(
          `update accounts
              set name = coalesce($2, name),
                  is_active = coalesce($3, is_active),
                  custodian_user_id = case when $4 then $5 else custodian_user_id end
            where id = $1`,
          [
            params.data.id,
            body.data.name ?? null,
            body.data.isActive ?? null,
            body.data.custodianUserId !== undefined,
            body.data.custodianUserId ?? null,
          ],
        )
        .catch(dbError);
      if (!rowCount) throw new DomainError('ACCOUNT_NOT_FOUND', 'Akun tidak ditemukan', 404);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.account.updated',
        entityType: 'account',
        entityId: params.data.id,
        after: body.data,
        ...meta(request),
      });
      return { id: params.data.id };
    });
    return reply.send({ data });
  });

  app.delete('/v1/finance/accounts/:id', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const params = idParams.safeParse(request.params);
    if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id akun tidak valid', 400);

    await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{ is_system: boolean }>(
        'select is_system from accounts where id = $1',
        [params.data.id],
      );
      if (!rows[0]) throw new DomainError('ACCOUNT_NOT_FOUND', 'Akun tidak ditemukan', 404);
      if (rows[0].is_system) {
        throw new DomainError('SYSTEM_ACCOUNT', 'Akun sistem tidak bisa dihapus', 409);
      }
      const used = await client.query('select 1 from journal_lines where account_id = $1 limit 1', [
        params.data.id,
      ]);
      if (used.rowCount) {
        throw new DomainError(
          'ACCOUNT_IN_USE',
          'Akun sudah punya transaksi; nonaktifkan saja',
          409,
        );
      }
      await client.query('delete from accounts where id = $1', [params.data.id]);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.account.deleted',
        entityType: 'account',
        entityId: params.data.id,
        ...meta(request),
      });
    });
    return reply.send({ data: { ok: true } });
  });

  app.get('/v1/finance/funds', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select id, code, name, kind, is_restricted, default_custodian_user_id, is_active
           from fund_components order by code`,
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.post('/v1/finance/funds', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const body = fundBody.safeParse(request.body);
    if (!body.success) throw new DomainError('VALIDATION_ERROR', 'Data komponen tidak valid', 400);
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client
        .query<{ id: string }>(
          `insert into fund_components
             (school_id, code, name, kind, is_restricted, default_custodian_user_id)
           values ($1, $2, $3, $4, $5, $6) returning id`,
          [
            request.auth.schoolId,
            body.data.code,
            body.data.name,
            body.data.kind,
            body.data.isRestricted,
            body.data.defaultCustodianUserId ?? null,
          ],
        )
        .catch(dbError);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.fund.created',
        entityType: 'fund_component',
        entityId: rows[0]!.id,
        after: { code: body.data.code },
        ...meta(request),
      });
      return rows[0]!;
    });
    return reply.status(201).send({ data });
  });

  app.patch('/v1/finance/funds/:id', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const params = idParams.safeParse(request.params);
    const body = fundPatch.safeParse(request.body);
    if (!params.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data komponen tidak valid', 400);
    }
    await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rowCount } = await client
        .query(
          `update fund_components
              set name = coalesce($2, name),
                  is_active = coalesce($3, is_active),
                  is_restricted = coalesce($4, is_restricted),
                  default_custodian_user_id = case when $5 then $6 else default_custodian_user_id end
            where id = $1`,
          [
            params.data.id,
            body.data.name ?? null,
            body.data.isActive ?? null,
            body.data.isRestricted ?? null,
            body.data.defaultCustodianUserId !== undefined,
            body.data.defaultCustodianUserId ?? null,
          ],
        )
        .catch(dbError);
      if (!rowCount) throw new DomainError('FUND_NOT_FOUND', 'Komponen tidak ditemukan', 404);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.fund.updated',
        entityType: 'fund_component',
        entityId: params.data.id,
        after: body.data,
        ...meta(request),
      });
    });
    return reply.send({ data: { id: params.data.id } });
  });

  app.delete('/v1/finance/funds/:id', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const params = idParams.safeParse(request.params);
    if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id komponen tidak valid', 400);
    await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{ n: string }>(
        `select (
           (select count(*) from invoices where fund_component_id = $1) +
           (select count(*) from journal_lines where fund_component_id = $1) +
           (select count(*) from expense_requests where fund_component_id = $1) +
           (select count(*) from custody_transfers where fund_component_id = $1) +
           (select count(*) from internal_loans where from_fund_id = $1 or to_fund_id = $1)
         )::text as n`,
        [params.data.id],
      );
      if (Number(rows[0]?.n ?? 0) > 0) {
        throw new DomainError(
          'FUND_IN_USE',
          'Komponen sudah dipakai transaksi; nonaktifkan saja',
          409,
        );
      }
      const { rowCount } = await client.query('delete from fund_components where id = $1', [
        params.data.id,
      ]);
      if (!rowCount) throw new DomainError('FUND_NOT_FOUND', 'Komponen tidak ditemukan', 404);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.fund.deleted',
        entityType: 'fund_component',
        entityId: params.data.id,
        ...meta(request),
      });
    });
    return reply.send({ data: { ok: true } });
  });

  app.get('/v1/finance/settings', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select default_cash_account_id, default_bank_account_id, principal_approval_threshold
           from finance_settings where school_id = $1`,
        [request.auth.schoolId],
      );
      return (
        rows[0] ?? {
          default_cash_account_id: null,
          default_bank_account_id: null,
          principal_approval_threshold: '1000000.00',
        }
      );
    });
    return reply.send({ data });
  });

  app.patch('/v1/finance/settings', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const body = settingsPatch.safeParse(request.body);
    if (!body.success) throw new DomainError('VALIDATION_ERROR', 'Pengaturan tidak valid', 400);
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{
        default_cash_account_id: string | null;
        default_bank_account_id: string | null;
        principal_approval_threshold: string;
      }>('select * from finance_settings where school_id = $1', [request.auth.schoolId]);
      const current = rows[0];
      if (!current) throw new DomainError('FINANCE_NOT_SETUP', 'Jalankan setup keuangan dulu', 409);

      for (const accountId of [
        body.data.defaultCashAccountId ?? null,
        body.data.defaultBankAccountId ?? null,
      ]) {
        if (!accountId) continue;
        const check = await client.query<{ is_cash: boolean }>(
          'select is_cash from accounts where id = $1',
          [accountId],
        );
        if (!check.rows[0]?.is_cash) {
          throw new DomainError('NOT_CASH_ACCOUNT', 'Akun default harus akun kas/bank', 400);
        }
      }

      await client.query(
        `update finance_settings
            set default_cash_account_id = case when $2 then $3 else default_cash_account_id end,
                default_bank_account_id = case when $4 then $5 else default_bank_account_id end,
                principal_approval_threshold = coalesce($6, principal_approval_threshold)
          where school_id = $1`,
        [
          request.auth.schoolId,
          body.data.defaultCashAccountId !== undefined,
          body.data.defaultCashAccountId ?? null,
          body.data.defaultBankAccountId !== undefined,
          body.data.defaultBankAccountId ?? null,
          body.data.principalApprovalThreshold ?? null,
        ],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.settings.updated',
        entityType: 'finance_settings',
        entityId: request.auth.schoolId,
        after: body.data,
        ...meta(request),
      });
      return { ok: true };
    });
    return reply.send({ data });
  });

  app.get('/v1/finance/periods', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select id, period_start, period_end, status, closed_at
           from fiscal_periods order by period_start desc`,
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.post('/v1/finance/periods', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.manage');
    const body = periodBody.safeParse(request.body);
    if (!body.success) throw new DomainError('VALIDATION_ERROR', 'Periode tidak valid', 400);
    if (body.data.periodEnd <= body.data.periodStart) {
      throw new DomainError('INVALID_RANGE', 'Tanggal selesai harus setelah mulai', 400);
    }
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const overlap = await client.query(
        'select 1 from fiscal_periods where period_start <= $1 and period_end >= $2 limit 1',
        [body.data.periodEnd, body.data.periodStart],
      );
      if (overlap.rowCount) {
        throw new DomainError('PERIOD_OVERLAP', 'Periode bertumpuk dengan periode lain', 409);
      }
      const { rows } = await client
        .query<{ id: string }>(
          `insert into fiscal_periods (school_id, period_start, period_end)
           values ($1, $2, $3) returning id`,
          [request.auth.schoolId, body.data.periodStart, body.data.periodEnd],
        )
        .catch(dbError);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.period.created',
        entityType: 'fiscal_period',
        entityId: rows[0]!.id,
        after: body.data,
        ...meta(request),
      });
      return rows[0]!;
    });
    return reply.status(201).send({ data });
  });
}
