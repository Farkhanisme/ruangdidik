import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
import { registerFinanceRoutes } from './finance/routes.js';
import { registerPaymentRoutes } from './finance/payments.js';
import { registerReportRoutes } from './finance/reports.js';
import { createCan } from './rbac/can.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // CI menyuntik env langsung.
}

const ownerUrl = process.env.DATABASE_URL;
const appPassword = process.env.APP_RW_PASSWORD;
const redisUrl = process.env.REDIS_URL;
if (!ownerUrl || !appPassword || !redisUrl) throw new Error('env belum lengkap');

const SECRET = 'rahasia-uji-yang-cukup-panjang-32';
const PASSWORD = 'kata-sandi-uji-123';

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const code = `IV${id}`;

const app = buildApp({ db, redis });
const can = createCan({ pool: db, ttlSeconds: 0 });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000 },
});
registerFinanceRoutes(app, { pool: db, secret: SECRET, can });
registerPaymentRoutes(app, { pool: db, secret: SECRET, can });
registerReportRoutes(app, { pool: db, secret: SECRET, can });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolId: string;
let yearId: string;
let termId: string;
let classA: string;
let classB: string;
let studentA1: string;
let adminToken: string;
let teacherToken: string;

const login = async (username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school: code, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolId = (
    await owner.query(
      "insert into schools (code, name, level) values ($1, 'Tenant Invoice API', 'MTs') returning id",
      [code],
    )
  ).rows[0].id as string;
  const insertUser = async (username: string, role: string) => {
    const userId = (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [schoolId, username, hash, username],
      )
    ).rows[0].id as string;
    await owner.query('insert into user_roles (school_id, user_id, role) values ($1, $2, $3)', [
      schoolId,
      userId,
      role,
    ]);
    return userId;
  };
  await insertUser(`inv_admin_${id}`, 'school_admin');
  await insertUser(`inv_guru_${id}`, 'teacher_staff');

  yearId = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2026/2027', '2026-07-01', '2027-06-30') returning id",
      [schoolId],
    )
  ).rows[0].id as string;
  termId = (
    await owner.query(
      "insert into terms (school_id, academic_year_id, name, starts_on, ends_on) values ($1, $2, 'Ganjil', '2026-07-01', '2026-12-31') returning id",
      [schoolId, yearId],
    )
  ).rows[0].id as string;
  const addClass = async (name: string) =>
    (
      await owner.query(
        'insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, $3) returning id',
        [schoolId, yearId, name],
      )
    ).rows[0].id as string;
  classA = await addClass('7A');
  classB = await addClass('7B');

  const addStudent = async (name: string, classId: string) => {
    const userId = await insertUser(`inv_siswa_${name.replaceAll(' ', '')}_${id}`, 'student');
    const studentId = (
      await owner.query(
        'insert into students (school_id, user_id, full_name, nisn, qr_token) values ($1, $2, $3, $4, $5) returning id',
        [schoolId, userId, name, `n${randomUUID().slice(0, 8)}`, randomUUID().replaceAll('-', '')],
      )
    ).rows[0].id as string;
    await owner.query(
      "insert into student_enrollments (school_id, student_id, class_id, academic_year_id, status) values ($1, $2, $3, $4, 'active')",
      [schoolId, studentId, classId, yearId],
    );
    return studentId;
  };
  studentA1 = await addStudent('Siswa A1', classA);
  await addStudent('Siswa A2', classA);
  await addStudent('Siswa B1', classB);

  adminToken = await login(`inv_admin_${id}`);
  teacherToken = await login(`inv_guru_${id}`);

  const setup = await app.inject({
    method: 'POST',
    url: '/v1/finance/setup',
    headers: bearer(adminToken),
  });
  expect(setup.statusCode).toBe(200);

  const period = await app.inject({
    method: 'POST',
    url: '/v1/finance/periods',
    headers: bearer(adminToken),
    payload: { periodStart: '2027-01-01', periodEnd: '2027-01-31' },
  });
  expect(period.statusCode).toBe(201);
});

afterAll(async () => {
  const ids = [[schoolId]];
  const client = await owner.connect();
  await client.query('set session_replication_role = replica');
  for (const table of [
    'payment_allocations',
    'student_credits',
    'payments',
    'invoices',
    'invoice_schedules',
    'journal_lines',
    'journal_entries',
    'finance_settings',
    'accounts',
    'fund_components',
    'fiscal_periods',
    'document_sequences',
    'idempotency_keys',
    'student_enrollments',
    'students',
    'classes',
    'terms',
    'academic_years',
  ]) {
    await client.query(`delete from ${table} where school_id = any($1::uuid[])`, ids);
  }
  await client.query('delete from credential_issuances where school_id = any($1::uuid[])', ids);
  await owner.query('delete from credential_sequences where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await client.query('delete from users where school_id = any($1::uuid[])', ids);
  await client.query('delete from schools where id = any($1::uuid[])', ids);
  await client.query('set session_replication_role = origin');
  client.release();
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

const createSchedule = async (body: Record<string, unknown>) => {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/finance/invoice-schedules',
    headers: bearer(adminToken),
    payload: body,
  });
  expect(res.statusCode).toBe(201);
  return res.json().data.id as string;
};

describe('tagihan siswa', () => {
  let infaq: string;
  let pengembangan: string;

  it('membuat skema bulanan dan semester', async () => {
    const funds = await app.inject({
      method: 'GET',
      url: '/v1/finance/funds',
      headers: bearer(adminToken),
    });
    const fundIds = Object.fromEntries(
      (funds.json().data as { id: string; code: string }[]).map((row) => [row.code, row.id]),
    );

    infaq = await createSchedule({
      fundComponentId: fundIds.INFAQ,
      academicYearId: yearId,
      termId,
      gradeLevel: 7,
      amount: 150000,
      dueDay: 10,
      recurrence: 'monthly',
    });
    pengembangan = await createSchedule({
      fundComponentId: fundIds.PENGEMBANGAN,
      academicYearId: yearId,
      termId,
      gradeLevel: 7,
      amount: 500000,
      dueDay: 15,
      recurrence: 'once',
    });

    const forbidden = await app.inject({
      method: 'POST',
      url: '/v1/finance/invoices/generate',
      headers: bearer(teacherToken),
      payload: { scheduleId: infaq, periodKey: '2027-01', dueDate: '2027-01-10' },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('generate idempoten per periode dan siswa', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/v1/finance/invoices/generate',
      headers: bearer(adminToken),
      payload: { scheduleId: infaq, periodKey: '2027-01', dueDate: '2027-01-10' },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data.created).toBe(3);

    const again = await app.inject({
      method: 'POST',
      url: '/v1/finance/invoices/generate',
      headers: bearer(adminToken),
      payload: { scheduleId: infaq, periodKey: '2027-01', dueDate: '2027-01-10' },
    });
    expect(again.json().data.created).toBe(0);

    const february = await app.inject({
      method: 'POST',
      url: '/v1/finance/invoices/generate',
      headers: bearer(adminToken),
      payload: { scheduleId: infaq, periodKey: '2027-02', dueDate: '2027-02-10' },
    });
    expect(february.json().data.created).toBe(3);

    const once = await app.inject({
      method: 'POST',
      url: '/v1/finance/invoices/generate',
      headers: bearer(adminToken),
      payload: { scheduleId: pengembangan, periodKey: '2026/2027-Ganjil', dueDate: '2027-01-15' },
    });
    expect(once.json().data.created).toBe(3);
  });

  it('daftar tagihan memuat outstanding dan filter kelas', async () => {
    const list = await app.inject({
      method: 'GET',
      url: `/v1/finance/invoices?classId=${classA}`,
      headers: bearer(adminToken),
    });
    expect(list.statusCode).toBe(200);
    const rows = list.json().data as { amount: string; outstanding: string; class_name: string }[];
    expect(rows).toHaveLength(6);
    expect(rows.every((row) => row.class_name === '7A')).toBe(true);
    expect(Number(rows[0]!.outstanding)).toBe(Number(rows[0]!.amount));
  });

  it('statement siswa dan penandaan overdue', async () => {
    const statement = await app.inject({
      method: 'GET',
      url: `/v1/finance/students/${studentA1}/statement`,
      headers: bearer(adminToken),
    });
    expect(statement.statusCode).toBe(200);
    expect(statement.json().data.invoices).toHaveLength(3);
    expect(statement.json().data.creditRemaining).toBe(0);

    await owner.query(
      "update invoices set due_date = '2026-12-01' where id = (select id from invoices where student_id = $1 order by due_date limit 1)",
      [studentA1],
    );
    const overdue = await app.inject({
      method: 'POST',
      url: '/v1/finance/invoices/mark-overdue',
      headers: bearer(adminToken),
    });
    expect(overdue.statusCode).toBe(200);
    expect(overdue.json().data.updated).toBeGreaterThanOrEqual(1);

    const list = await app.inject({
      method: 'GET',
      url: '/v1/finance/invoices?status=overdue',
      headers: bearer(adminToken),
    });
    expect(list.json().data.length).toBeGreaterThanOrEqual(1);
  });

  it('menolak skema untuk semester/kelas tahun lain', async () => {
    const funds = await app.inject({
      method: 'GET',
      url: '/v1/finance/funds',
      headers: bearer(adminToken),
    });
    const infaqId = (funds.json().data as { id: string; code: string }[]).find(
      (row) => row.code === 'INFAQ',
    )!.id;
    const otherYear = (
      await owner.query(
        "insert into academic_years (school_id, name, starts_on, ends_on) values ($1, '2027/2028', '2027-07-01', '2028-06-30') returning id",
        [schoolId],
      )
    ).rows[0].id as string;
    const res = await app.inject({
      method: 'POST',
      url: '/v1/finance/invoice-schedules',
      headers: bearer(adminToken),
      payload: {
        fundComponentId: infaqId,
        academicYearId: otherYear,
        termId,
        amount: 1000,
        dueDay: 5,
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('TERM_MISMATCH');
    await owner.query('delete from academic_years where id = $1', [otherYear]);
  });
});

describe('pembayaran', () => {
  const pay = (payload: Record<string, unknown>, key: string | null = randomUUID()) =>
    app.inject({
      method: 'POST',
      url: '/v1/finance/payments',
      headers: {
        ...bearer(adminToken),
        ...(key ? { 'idempotency-key': key } : {}),
      },
      payload,
    });

  const context = async () => {
    const accounts = await app.inject({
      method: 'GET',
      url: '/v1/finance/accounts',
      headers: bearer(adminToken),
    });
    const cash = (accounts.json().data as { id: string; code: string }[]).find(
      (row) => row.code === 'KAS_TU',
    )!.id;
    const invoices = await app.inject({
      method: 'GET',
      url: `/v1/finance/invoices?status=open&q=Siswa%20A1`,
      headers: bearer(adminToken),
    });
    const invoice = (invoices.json().data as { id: string; outstanding: string }[])[0]!;
    return { cash, invoice };
  };

  it('mewajibkan Idempotency-Key dan menolak guru', async () => {
    const { cash, invoice } = await context();
    const noKey = await pay(
      {
        studentId: studentA1,
        paidAt: '2027-01-05T08:00:00+07:00',
        method: 'cash',
        cashAccountId: cash,
        amount: 1000,
        allocations: [{ invoiceId: invoice.id, amount: 1000 }],
      },
      null,
    );
    expect(noKey.statusCode).toBe(400);
    expect(noKey.json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const forbidden = await app.inject({
      method: 'POST',
      url: '/v1/finance/payments',
      headers: { ...bearer(teacherToken), 'idempotency-key': randomUUID() },
      payload: {},
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('mencatat pembayaran, alokasi, kuitansi, dan idempoten', async () => {
    const { cash, invoice } = await context();
    const key = randomUUID();
    const payload = {
      studentId: studentA1,
      paidAt: '2027-01-05T08:00:00+07:00',
      method: 'cash',
      cashAccountId: cash,
      amount: 100000,
      allocations: [{ invoiceId: invoice.id, amount: 100000 }],
    };

    const first = await pay(payload, key);
    expect(first.statusCode).toBe(201);
    const payment = first.json().data;
    expect(payment.receiptNo).toMatch(/^KWT\/2027-01\/\d{6}$/);

    const replay = await pay(payload, key);
    expect(replay.statusCode).toBe(201);
    expect(replay.json().data.receiptNo).toBe(payment.receiptNo);

    const conflict = await pay({ ...payload, amount: 90000 }, key);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('IDEMPOTENCY_CONFLICT');

    const receipt = await app.inject({
      method: 'GET',
      url: `/v1/finance/payments/${payment.id}/receipt.pdf`,
      headers: bearer(adminToken),
    });
    expect(receipt.statusCode).toBe(200);
    expect(receipt.headers['content-type']).toContain('application/pdf');
    expect(receipt.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');

    const invoices = await app.inject({
      method: 'GET',
      url: `/v1/finance/invoices?q=Siswa%20A1`,
      headers: bearer(adminToken),
    });
    const row = (
      invoices.json().data as { id: string; status: string; outstanding: string }[]
    ).find((item) => item.id === invoice.id)!;
    expect(row.status).toBe('partial');
    expect(Number(row.outstanding)).toBe(Number(invoice.outstanding) - 100000);

    // Void: jurnal balik, tagihan kembali terbuka.
    const voided = await app.inject({
      method: 'POST',
      url: `/v1/finance/payments/${payment.id}/void`,
      headers: bearer(adminToken),
      payload: { reason: 'Salah input' },
    });
    expect(voided.statusCode).toBe(200);
    expect(voided.json().data.reversalEntryId).toBeTruthy();

    const afterVoid = await app.inject({
      method: 'GET',
      url: `/v1/finance/invoices?q=Siswa%20A1`,
      headers: bearer(adminToken),
    });
    const restored = (
      afterVoid.json().data as { id: string; status: string; outstanding: string }[]
    ).find((item) => item.id === invoice.id)!;
    expect(restored.status).toBe('open');
    expect(Number(restored.outstanding)).toBe(Number(invoice.outstanding));
  });

  it('kelebihan bayar menjadi kredit siswa', async () => {
    const { cash } = await context();
    const res = await pay({
      studentId: studentA1,
      paidAt: '2027-01-06T08:00:00+07:00',
      method: 'transfer',
      cashAccountId: cash,
      amount: 200000,
      allocations: [],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.credit).toBe(200000);

    const statement = await app.inject({
      method: 'GET',
      url: `/v1/finance/students/${studentA1}/statement`,
      headers: bearer(adminToken),
    });
    expect(statement.json().data.creditRemaining).toBe(200000);
  });
});

describe('laporan keuangan', () => {
  it('buku kas memuat saldo berjalan dari pembayaran posted', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/cash-book?from=2026-12-01&to=2027-01-31',
      headers: bearer(adminToken),
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    const kas = (data.accounts as { code: string; balance: number }[]).find(
      (row) => row.code === 'KAS_TU',
    )!;
    expect(kas.balance).toBe(200000);
    const last = (data.rows as { balance: number }[]).at(-1)!;
    expect(last.balance).toBe(200000);
  });

  it('saldo dana, tunggakan, dan rekap pembayaran konsisten', async () => {
    const funds = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/fund-balances?asOf=2027-01-31',
      headers: bearer(adminToken),
    });
    expect(funds.statusCode).toBe(200);
    expect(
      (funds.json().data as { balance: string }[]).every((row) => Number(row.balance) === 0),
    ).toBe(true);

    const outstanding = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/outstanding',
      headers: bearer(adminToken),
    });
    expect(outstanding.statusCode).toBe(200);
    expect(outstanding.json().data.total).toBeGreaterThan(0);
    expect(outstanding.json().data.byFund.length).toBeGreaterThan(0);

    const payments = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/payments?from=2026-12-01&to=2027-01-31',
      headers: bearer(adminToken),
    });
    expect(payments.statusCode).toBe(200);
    expect(payments.json().data).toMatchObject({ count: 1, total: 200000 });
  });

  it('ringkasan, daftar pembayaran, dan filter tagihan per siswa', async () => {
    const summary = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/summary',
      headers: bearer(adminToken),
    });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().data.cash).toBe(200000);
    expect(summary.json().data.outstanding.total).toBeGreaterThan(0);
    expect(summary.json().data.paymentsMonth.count).toBe(0);

    const payments = await app.inject({
      method: 'GET',
      url: '/v1/finance/payments',
      headers: bearer(adminToken),
    });
    expect(payments.statusCode).toBe(200);
    expect(payments.json().data).toHaveLength(2);
    expect(
      (payments.json().data as { status: string; amount: string }[]).find(
        (row) => row.status === 'posted',
      ),
    ).toMatchObject({ status: 'posted', amount: '200000.00' });

    const own = await app.inject({
      method: 'GET',
      url: `/v1/finance/invoices?studentId=${studentA1}`,
      headers: bearer(adminToken),
    });
    expect(own.statusCode).toBe(200);
    expect(
      (own.json().data as { student_id: string }[]).every((row) => row.student_id === studentA1),
    ).toBe(true);
  });

  it('menolak laporan untuk peran tanpa izin', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/cash-book',
      headers: bearer(teacherToken),
    });
    expect(res.statusCode).toBe(403);
  });
});
