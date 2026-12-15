import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';
import { buildReceiptPdf } from './receipt.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idParams = z.object({ id: z.string().regex(UUID) });

const paymentBody = z.object({
  studentId: z.string().regex(UUID),
  paidAt: z.string().datetime({ offset: true }),
  method: z.enum(['cash', 'transfer', 'other']),
  cashAccountId: z.string().regex(UUID),
  amount: z.number().int().positive(),
  allocations: z
    .array(z.object({ invoiceId: z.string().regex(UUID), amount: z.number().int().positive() }))
    .max(50)
    .default([]),
  note: z.string().max(500).optional(),
});

const voidBody = z.object({ reason: z.string().min(1).max(300) });

export interface PaymentDeps {
  pool: Pool;
  secret: string;
  can: Can;
}

export interface JournalLine {
  accountId: string;
  fundComponentId: string | null;
  debit: number;
  credit: number;
  memo?: string;
}

export function meta(request: FastifyRequest) {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

export async function authorize(can: Can, request: FastifyRequest, permission: string) {
  const actor = { schoolId: request.auth.schoolId, userId: request.auth.userId };
  if (!(await can(actor, permission))) {
    throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
  }
  return actor;
}

export async function periodOf(client: PoolClient, schoolId: string, at: string) {
  const { rows } = await client.query<{ entry_date: string; period_key: string }>(
    `select (($2::timestamptz) at time zone coalesce(s.timezone, 'Asia/Jakarta'))::date::text as entry_date,
            to_char(($2::timestamptz) at time zone coalesce(s.timezone, 'Asia/Jakarta'), 'YYYY-MM') as period_key
       from schools s where s.id = $1`,
    [schoolId, at],
  );
  if (!rows[0]) throw new DomainError('SCHOOL_NOT_FOUND', 'Sekolah tidak ditemukan', 404);
  return rows[0];
}

export async function createPostedEntry(
  client: PoolClient,
  schoolId: string,
  actorUserId: string,
  input: {
    entryDate: string;
    periodKey: string;
    description: string;
    sourceType: string;
    sourceId: string | null;
    reversalOf?: string | null;
    lines: JournalLine[];
  },
): Promise<string> {
  const seq = await client.query<{ next_document_no: string }>(
    "select next_document_no($1, 'journal', $2)",
    [schoolId, input.periodKey],
  );
  const entryNo = `JE/${input.periodKey}/${String(seq.rows[0]!.next_document_no).padStart(6, '0')}`;
  const { rows } = await client.query<{ id: string }>(
    `insert into journal_entries
       (school_id, entry_no, entry_date, description, source_type, source_id,
        reversal_of_entry_id, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [
      schoolId,
      entryNo,
      input.entryDate,
      input.description,
      input.sourceType,
      input.sourceId,
      input.reversalOf ?? null,
      actorUserId,
    ],
  );
  const entryId = rows[0]!.id;
  for (const [index, line] of input.lines.entries()) {
    await client.query(
      `insert into journal_lines
         (school_id, entry_id, line_no, account_id, fund_component_id, debit, credit, memo)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        schoolId,
        entryId,
        index + 1,
        line.accountId,
        line.fundComponentId,
        line.debit,
        line.credit,
        line.memo ?? null,
      ],
    );
  }
  await client.query(
    "update journal_entries set status = 'posted', posted_by = $2, posted_at = now() where id = $1",
    [entryId, actorUserId],
  );
  return entryId;
}

async function refreshInvoiceStatus(client: PoolClient, invoiceId: string): Promise<void> {
  await client.query(
    `update invoices i
        set status = case
          when (i.amount - i.discount_amount) <=
               coalesce((select sum(amount) from payment_allocations where invoice_id = i.id), 0)
            then 'paid'::invoice_status
          when coalesce((select sum(amount) from payment_allocations where invoice_id = i.id), 0) > 0
            then 'partial'::invoice_status
          when i.due_date < current_date then 'overdue'::invoice_status
          else 'open'::invoice_status
        end
      where i.id = $1`,
    [invoiceId],
  );
}

export function registerPaymentRoutes(app: FastifyInstance, deps: PaymentDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.post('/v1/finance/payments', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.payment.record');
    const body = paymentBody.safeParse(request.body);
    if (!body.success)
      throw new DomainError('VALIDATION_ERROR', 'Data pembayaran tidak valid', 400);
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 8 || key.length > 100) {
      throw new DomainError(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Header Idempotency-Key wajib (8–100 karakter)',
        400,
      );
    }
    const requestHash = createHash('sha256').update(JSON.stringify(body.data)).digest('hex');

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const claimed = await client.query<{ id: string }>(
        `insert into idempotency_keys (school_id, key, endpoint, request_hash)
         values ($1, $2, 'POST /v1/finance/payments', $3)
         on conflict (school_id, key, endpoint) do nothing
         returning id`,
        [request.auth.schoolId, key, requestHash],
      );
      if (!claimed.rowCount) {
        const { rows } = await client.query<{
          request_hash: string;
          response_code: number | null;
          response_body: unknown;
        }>(
          `select request_hash, response_code, response_body from idempotency_keys
            where school_id = $1 and key = $2 and endpoint = 'POST /v1/finance/payments'`,
          [request.auth.schoolId, key],
        );
        const existing = rows[0];
        if (!existing || existing.request_hash !== requestHash) {
          throw new DomainError(
            'IDEMPOTENCY_CONFLICT',
            'Kunci dipakai untuk permintaan berbeda',
            409,
          );
        }
        if (!existing.response_body) {
          throw new DomainError('IDEMPOTENCY_IN_PROGRESS', 'Permintaan sedang diproses', 409);
        }
        return { replay: { code: existing.response_code ?? 200, body: existing.response_body } };
      }

      const student = await client.query('select id, full_name from students where id = $1', [
        body.data.studentId,
      ]);
      if (!student.rows[0]) throw new DomainError('STUDENT_NOT_FOUND', 'Siswa tidak ada', 404);
      const cash = await client.query<{ is_cash: boolean }>(
        'select is_cash from accounts where id = $1',
        [body.data.cashAccountId],
      );
      if (!cash.rows[0]?.is_cash) {
        throw new DomainError('NOT_CASH_ACCOUNT', 'Akun pembayaran harus akun kas/bank', 400);
      }

      const allocationSum = body.data.allocations.reduce((sum, row) => sum + row.amount, 0);
      if (allocationSum > body.data.amount) {
        throw new DomainError('ALLOCATION_OVERFLOW', 'Alokasi melebihi nominal pembayaran', 400);
      }
      if (
        new Set(body.data.allocations.map((row) => row.invoiceId)).size !==
        body.data.allocations.length
      ) {
        throw new DomainError(
          'DUPLICATE_ALLOCATION',
          'Tagihan yang sama dialokasikan dua kali',
          400,
        );
      }

      const invoices = new Map<
        string,
        { amount: number; discount: number; paid: number; fund: string; status: string }
      >();
      if (body.data.allocations.length > 0) {
        const { rows } = await client.query<{
          id: string;
          amount: string;
          discount_amount: string;
          fund_component_id: string;
          status: string;
          paid: string;
        }>(
          `select i.id, i.amount, i.discount_amount, i.fund_component_id, i.status,
                  coalesce((select sum(amount) from payment_allocations pa where pa.invoice_id = i.id), 0) as paid
             from invoices i
            where i.student_id = $1 and i.id = any($2::uuid[])
            for update`,
          [body.data.studentId, body.data.allocations.map((row) => row.invoiceId)],
        );
        for (const row of rows) {
          invoices.set(row.id, {
            amount: Number(row.amount),
            discount: Number(row.discount_amount),
            paid: Number(row.paid),
            fund: row.fund_component_id,
            status: row.status,
          });
        }
        for (const allocation of body.data.allocations) {
          const invoice = invoices.get(allocation.invoiceId);
          if (!invoice) throw new DomainError('INVOICE_NOT_FOUND', 'Tagihan tidak ditemukan', 404);
          if (invoice.status === 'void' || invoice.status === 'paid') {
            throw new DomainError('INVOICE_NOT_PAYABLE', 'Tagihan sudah lunas/dibatalkan', 409);
          }
          const outstanding = invoice.amount - invoice.discount - invoice.paid;
          if (allocation.amount > outstanding) {
            throw new DomainError('ALLOCATION_OVERFLOW', 'Alokasi melebihi sisa tagihan', 400);
          }
        }
      }

      const accounts = await client.query<{ code: string; id: string }>(
        "select code, id from accounts where code in ('PENDAPATAN_DANA', 'LIAB_KREDIT_SISWA')",
      );
      const accountId = (code: string) => accounts.rows.find((row) => row.code === code)?.id;
      const revenueAccount = accountId('PENDAPATAN_DANA');
      const creditAccount = accountId('LIAB_KREDIT_SISWA');
      if (!revenueAccount || !creditAccount) {
        throw new DomainError('CHART_NOT_READY', 'Akun standar belum lengkap; jalankan setup', 409);
      }

      const period = await periodOf(client, request.auth.schoolId, body.data.paidAt);
      const credit = body.data.amount - allocationSum;
      const lines: JournalLine[] = [
        {
          accountId: body.data.cashAccountId,
          fundComponentId: null,
          debit: body.data.amount,
          credit: 0,
          memo: 'Penerimaan pembayaran',
        },
      ];
      for (const allocation of body.data.allocations) {
        const invoice = invoices.get(allocation.invoiceId)!;
        lines.push({
          accountId: revenueAccount,
          fundComponentId: invoice.fund,
          debit: 0,
          credit: allocation.amount,
          memo: `Tagihan ${allocation.invoiceId}`,
        });
      }
      if (credit > 0) {
        lines.push({
          accountId: creditAccount,
          fundComponentId: null,
          debit: 0,
          credit,
          memo: 'Kelebihan bayar',
        });
      }

      const paymentId = randomUUID();
      const seq = await client.query<{ next_document_no: string }>(
        "select next_document_no($1, 'receipt', $2)",
        [request.auth.schoolId, period.period_key],
      );
      const receiptNo = `KWT/${period.period_key}/${String(seq.rows[0]!.next_document_no).padStart(6, '0')}`;

      const entryId = await createPostedEntry(client, request.auth.schoolId, actor.userId, {
        entryDate: period.entry_date,
        periodKey: period.period_key,
        description: `Pembayaran ${receiptNo}`,
        sourceType: 'payment',
        sourceId: paymentId,
        lines,
      });

      await client.query(
        `insert into payments
           (id, school_id, student_id, receipt_no, paid_at, method, cash_account_id,
            amount, received_by_user_id, journal_entry_id, status, note)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'posted', $11)`,
        [
          paymentId,
          request.auth.schoolId,
          body.data.studentId,
          receiptNo,
          body.data.paidAt,
          body.data.method,
          body.data.cashAccountId,
          body.data.amount,
          actor.userId,
          entryId,
          body.data.note ?? null,
        ],
      );
      for (const allocation of body.data.allocations) {
        await client.query(
          `insert into payment_allocations (school_id, payment_id, invoice_id, amount)
           values ($1, $2, $3, $4)`,
          [request.auth.schoolId, paymentId, allocation.invoiceId, allocation.amount],
        );
        await refreshInvoiceStatus(client, allocation.invoiceId);
      }
      if (credit > 0) {
        await client.query(
          `insert into student_credits
             (school_id, student_id, source_payment_id, amount, remaining, status)
           values ($1, $2, $3, $4, $4, 'open')`,
          [request.auth.schoolId, body.data.studentId, paymentId, credit],
        );
      }

      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.payment.posted',
        entityType: 'payment',
        entityId: paymentId,
        after: { receiptNo, amount: body.data.amount, credit },
        ...meta(request),
      });

      const response = {
        data: {
          id: paymentId,
          receiptNo,
          amount: body.data.amount,
          credit,
          journalEntryId: entryId,
        },
      };
      await client.query(
        `update idempotency_keys set response_code = 201, response_body = $3
          where school_id = $1 and key = $2 and endpoint = 'POST /v1/finance/payments'`,
        [request.auth.schoolId, key, JSON.stringify(response)],
      );
      return { response };
    });

    if ('replay' in result) return reply.status(result.replay.code).send(result.replay.body);
    return reply.status(201).send(result.response);
  });

  app.get('/v1/finance/payments', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const query = z
      .object({
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        studentId: z.string().regex(UUID).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      })
      .safeParse(request.query);
    if (!query.success) throw new DomainError('VALIDATION_ERROR', 'Filter tidak valid', 400);

    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select p.id, p.receipt_no, p.paid_at, p.method, p.amount, p.status, p.note,
                st.full_name, st.nisn
           from payments p join students st on st.id = p.student_id
          where (($1::date is null) or p.paid_at >= $1::date)
            and (($2::date is null) or p.paid_at < ($2::date + interval '1 day'))
            and ($3::uuid is null or p.student_id = $3)
          order by p.paid_at desc
          limit $4`,
        [
          query.data.from ?? null,
          query.data.to ?? null,
          query.data.studentId ?? null,
          query.data.limit,
        ],
      );
      return rows;
    });
    return reply.send({ data: rows });
  });

  app.get('/v1/finance/payments/:id/receipt.pdf', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'finance.read');
    const params = idParams.safeParse(request.params);
    if (!params.success)
      throw new DomainError('VALIDATION_ERROR', 'Id pembayaran tidak valid', 400);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{
        receipt_no: string;
        paid_at: string;
        method: string;
        amount: string;
        note: string | null;
        student_name: string;
        nisn: string | null;
        school_name: string;
        credit: string;
      }>(
        `select p.receipt_no, p.paid_at, p.method, p.amount, p.note,
                st.full_name as student_name, st.nisn, sc.name as school_name,
                coalesce((select sum(remaining) from student_credits where source_payment_id = p.id and status = 'open'), 0) as credit
           from payments p
           join students st on st.id = p.student_id
           join schools sc on sc.id = p.school_id
          where p.id = $1`,
        [params.data.id],
      );
      if (!rows[0]) throw new DomainError('PAYMENT_NOT_FOUND', 'Pembayaran tidak ditemukan', 404);
      const allocations = await client.query<{
        fund_name: string;
        period_key: string;
        amount: string;
      }>(
        `select f.name as fund_name, i.period_key, pa.amount
           from payment_allocations pa
           join invoices i on i.id = pa.invoice_id
           join fund_components f on f.id = i.fund_component_id
          where pa.payment_id = $1`,
        [params.data.id],
      );
      return { payment: rows[0], allocations: allocations.rows };
    });

    const pdf = await buildReceiptPdf({
      schoolName: data.payment.school_name,
      receiptNo: data.payment.receipt_no,
      paidAt: data.payment.paid_at,
      method: data.payment.method,
      studentName: data.payment.student_name,
      nisn: data.payment.nisn,
      amount: Number(data.payment.amount),
      allocations: data.allocations.map((row) => ({
        fundName: row.fund_name,
        periodKey: row.period_key,
        amount: Number(row.amount),
      })),
      credit: Number(data.payment.credit),
      note: data.payment.note,
    });

    return reply
      .header('content-type', 'application/pdf')
      .header(
        'content-disposition',
        `inline; filename="kuitansi-${data.payment.receipt_no.replaceAll('/', '-')}.pdf"`,
      )
      .send(Buffer.from(pdf));
  });

  app.post('/v1/finance/payments/:id/void', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'finance.payment.record');
    const params = idParams.safeParse(request.params);
    const body = voidBody.safeParse(request.body);
    if (!params.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data pembatalan tidak valid', 400);
    }

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{
        id: string;
        student_id: string;
        receipt_no: string;
        amount: string;
        status: string;
        journal_entry_id: string;
      }>(
        `select id, student_id, receipt_no, amount, status, journal_entry_id
           from payments where id = $1 for update`,
        [params.data.id],
      );
      const payment = rows[0];
      if (!payment) throw new DomainError('PAYMENT_NOT_FOUND', 'Pembayaran tidak ditemukan', 404);
      if (payment.status !== 'posted') {
        throw new DomainError('PAYMENT_VOID', 'Pembayaran sudah dibatalkan', 409);
      }

      const originalPeriod = await client.query<{ status: string }>(
        `select fp.status from journal_entries e
           join fiscal_periods fp on fp.school_id = e.school_id
            and e.entry_date between fp.period_start and fp.period_end
          where e.id = $1`,
        [payment.journal_entry_id],
      );
      if (originalPeriod.rows[0]?.status !== 'open') {
        throw new DomainError('PERIOD_CLOSED', 'Periode pembayaran sudah ditutup', 409);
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
        [payment.journal_entry_id],
      );
      const period = await periodOf(client, request.auth.schoolId, new Date().toISOString());
      const entryId = await createPostedEntry(client, request.auth.schoolId, actor.userId, {
        entryDate: period.entry_date,
        periodKey: period.period_key,
        description: `Pembatalan ${payment.receipt_no}: ${body.data.reason}`,
        sourceType: 'adjustment',
        sourceId: payment.id,
        reversalOf: payment.journal_entry_id,
        lines: original.rows.map((row) => ({
          accountId: row.account_id,
          fundComponentId: row.fund_component_id,
          debit: Number(row.credit),
          credit: Number(row.debit),
          memo: row.memo ?? '',
        })),
      });

      const affected = await client.query<{ invoice_id: string }>(
        'select invoice_id from payment_allocations where payment_id = $1',
        [payment.id],
      );
      await client.query('delete from payment_allocations where payment_id = $1', [payment.id]);
      for (const row of affected.rows) await refreshInvoiceStatus(client, row.invoice_id);
      await client.query(
        "update student_credits set status = 'void', remaining = 0 where source_payment_id = $1",
        [payment.id],
      );
      await client.query("update payments set status = 'void' where id = $1", [payment.id]);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'finance.payment.void',
        entityType: 'payment',
        entityId: payment.id,
        after: { reason: body.data.reason, reversalEntryId: entryId },
        ...meta(request),
      });
      return { id: payment.id, reversalEntryId: entryId };
    });

    return reply.send({ data });
  });
}
