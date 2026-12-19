import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { registerAttendanceReportRoutes } from './attendance/report-routes.js';
import { hashPassword } from './auth/password.js';
import { registerAuthRoutes } from './auth/routes.js';
import { appDatabaseUrl } from './db.js';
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

const SECRET = 'rahasia-uji-laporan-yang-cukup-32';
const PASSWORD = 'kata-sandi-laporan-123';

const owner = new Pool({ connectionString: ownerUrl });
const db = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
const can = createCan({ pool: db, ttlSeconds: 0 });

const app = buildApp({ db, redis });
registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: SECRET,
  limits: { login: 1000, loginIp: 1000, refresh: 1000 },
});
registerAttendanceReportRoutes(app, { pool: db, secret: SECRET, can });

const id = randomUUID().replaceAll('-', '').slice(0, 6);
const codeA = `U${id}`;
const codeB = `V${id}`;
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let schoolA: string;
let schoolB: string;
let classA1: string;
let classA2: string;
let classB1: string;
let studentA1: string;
let studentA2: string;
let studentA3: string;
let studentB1: string;
let adminAToken: string;
let principalAToken: string;
let adminBToken: string;

const login = async (school: string, username: string) =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { school, username, password: PASSWORD },
    })
  ).json().data.accessToken as string;

beforeAll(async () => {
  const hash = await hashPassword(PASSWORD);
  schoolA = (
    await owner.query(
      "insert into schools (code, name, level, timezone) values ($1, 'Tenant Laporan A', 'MTs', 'UTC') returning id",
      [codeA],
    )
  ).rows[0].id;
  schoolB = (
    await owner.query(
      "insert into schools (code, name, level, timezone) values ($1, 'Tenant Laporan B', 'MTs', 'UTC') returning id",
      [codeB],
    )
  ).rows[0].id;

  const insertUser = async (school: string, username: string) =>
    (
      await owner.query(
        'insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, $2, $3, $4, false) returning id',
        [school, username, hash, username],
      )
    ).rows[0].id as string;

  const adminA = await insertUser(schoolA, `rep_admin_a_${id}`);
  const principalA = await insertUser(schoolA, `rep_kepsek_a_${id}`);
  const adminB = await insertUser(schoolB, `rep_admin_b_${id}`);
  await owner.query(
    "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin'), ($1, $3, 'principal'), ($4, $5, 'school_admin')",
    [schoolA, adminA, principalA, schoolB, adminB],
  );

  const yearA = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on, is_active) values ($1, '2026/2027', '2026-07-01', '2027-06-30', true) returning id",
      [schoolA],
    )
  ).rows[0].id;
  const yearB = (
    await owner.query(
      "insert into academic_years (school_id, name, starts_on, ends_on, is_active) values ($1, '2026/2027', '2026-07-01', '2027-06-30', true) returning id",
      [schoolB],
    )
  ).rows[0].id;

  classA1 = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, 'VII A') returning id",
      [schoolA, yearA],
    )
  ).rows[0].id;
  classA2 = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, 'VII B') returning id",
      [schoolA, yearA],
    )
  ).rows[0].id;
  classB1 = (
    await owner.query(
      "insert into classes (school_id, academic_year_id, grade_level, name) values ($1, $2, 7, 'VII A') returning id",
      [schoolB, yearB],
    )
  ).rows[0].id;

  const insertStudent = async (
    school: string,
    suffix: string,
    fullName: string,
    nisn: string,
    classId: string,
    academicYearId: string,
  ) => {
    const userId = await insertUser(school, `rep_siswa_${suffix}_${id}`);
    const studentId = (
      await owner.query<{ id: string }>(
        'insert into students (school_id, user_id, nisn, full_name, qr_token) values ($1, $2, $3, $4, $5) returning id',
        [school, userId, nisn, fullName, `qr-${id}-${suffix}`],
      )
    ).rows[0]!.id;
    await owner.query(
      'insert into student_enrollments (school_id, student_id, class_id, academic_year_id) values ($1, $2, $3, $4)',
      [school, studentId, classId, academicYearId],
    );
    return studentId;
  };

  studentA1 = await insertStudent(schoolA, 'a1', 'Siswa A1', '1001', classA1, yearA);
  studentA2 = await insertStudent(schoolA, 'a2', 'Siswa A2', '1002', classA1, yearA);
  studentA3 = await insertStudent(schoolA, 'a3', 'Siswa A3', '1003', classA2, yearA);
  studentB1 = await insertStudent(schoolB, 'b1', 'Siswa B1', '2001', classB1, yearB);

  await owner.query(
    `insert into attendance_daily
       (school_id, student_id, attendance_date, status, check_in_at, source, note)
     values
       ($1, $2, '2027-04-01', 'present', '2027-04-01T06:30:00Z', 'qr', null),
       ($1, $3, '2027-04-01', 'late', '2027-04-01T07:30:00Z', 'qr', null),
       ($1, $4, '2027-04-01', 'absent', null, 'system', 'Tanpa scan'),
       ($1, $2, '2027-04-02', 'sick', null, 'manual', 'Surat dokter'),
       ($1, $4, '2027-04-02', 'present', '2027-04-02T06:20:00Z', 'qr', null),
       ($1, $2, '2027-03-31', 'present', '2027-03-31T06:20:00Z', 'qr', null)`,
    [schoolA, studentA1, studentA2, studentA3],
  );

  adminAToken = await login(codeA, `rep_admin_a_${id}`);
  principalAToken = await login(codeA, `rep_kepsek_a_${id}`);
  adminBToken = await login(codeB, `rep_admin_b_${id}`);
});

afterAll(async () => {
  const ids = [[schoolA, schoolB]];
  await owner.query('delete from attendance_daily where school_id = any($1::uuid[])', ids);
  await owner.query('delete from student_enrollments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from classes where school_id = any($1::uuid[])', ids);
  await owner.query('delete from academic_years where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await redis.del(
    'login-ip:127.0.0.1',
    `login:127.0.0.1:${codeA}:rep_admin_a_${id}`,
    `login:127.0.0.1:${codeA}:rep_kepsek_a_${id}`,
    `login:127.0.0.1:${codeB}:rep_admin_b_${id}`,
  );
  await app.close();
  await owner.end();
  await db.end();
  redis.disconnect();
});

describe('laporan absensi', () => {
  it('menyajikan rekap harian per kelas dengan filter dan isolasi tenant', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/attendance/reports/daily?date=2027-04-01',
      headers: bearer(principalAToken),
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.schoolName).toBe('Tenant Laporan A');
    expect(data.classes).toEqual([
      {
        classId: classA1,
        className: 'VII A',
        academicYearName: '2026/2027',
        total: 2,
        present: 1,
        late: 1,
        absent: 0,
        excused: 0,
        sick: 0,
        notRecorded: 0,
      },
      {
        classId: classA2,
        className: 'VII B',
        academicYearName: '2026/2027',
        total: 1,
        present: 0,
        late: 0,
        absent: 1,
        excused: 0,
        sick: 0,
        notRecorded: 0,
      },
    ]);
    const students = data.students as Record<string, unknown>[];
    expect(students).toHaveLength(3);
    expect(students.find((row) => row.studentId === studentA1)).toMatchObject({
      fullName: 'Siswa A1',
      nisn: '1001',
      className: 'VII A',
      status: 'present',
      source: 'qr',
    });
    expect(students.find((row) => row.studentId === studentA3)).toMatchObject({
      status: 'absent',
      source: 'system',
      note: 'Tanpa scan',
    });

    const filtered = await app.inject({
      method: 'GET',
      url: `/v1/attendance/reports/daily?date=2027-04-01&classId=${classA1}`,
      headers: bearer(principalAToken),
    });
    expect(filtered.json().data.students).toHaveLength(2);
    expect(filtered.json().data.classes).toHaveLength(1);

    const unrecorded = await app.inject({
      method: 'GET',
      url: '/v1/attendance/reports/daily?date=2027-04-03',
      headers: bearer(principalAToken),
    });
    expect(
      (unrecorded.json().data.students as { status: string | null }[]).every(
        (row) => row.status === null,
      ),
    ).toBe(true);
    expect(unrecorded.json().data.classes[0].notRecorded).toBe(2);
    expect(unrecorded.json().data.classes[1].notRecorded).toBe(1);

    const foreignFilter = await app.inject({
      method: 'GET',
      url: `/v1/attendance/reports/daily?date=2027-04-01&classId=${classB1}`,
      headers: bearer(adminAToken),
    });
    expect(foreignFilter.json().data.students).toEqual([]);

    const tenantB = await app.inject({
      method: 'GET',
      url: '/v1/attendance/reports/daily?date=2027-04-01',
      headers: bearer(adminBToken),
    });
    expect(tenantB.json().data.students).toHaveLength(1);
    expect(tenantB.json().data.students[0].studentId).toBe(studentB1);
    expect(tenantB.json().data.students[0].status).toBeNull();

    const invalid = await app.inject({
      method: 'GET',
      url: '/v1/attendance/reports/daily?date=2027-02-30',
      headers: bearer(principalAToken),
    });
    expect(invalid.statusCode).toBe(400);
  });

  it('menyajikan rekap bulanan per siswa dengan hitungan status', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/attendance/reports/monthly?month=2027-04',
      headers: bearer(principalAToken),
    });
    expect(res.statusCode).toBe(200);
    const students = res.json().data.students as Record<string, unknown>[];
    expect(students).toHaveLength(3);
    expect(students.find((row) => row.studentId === studentA1)).toMatchObject({
      recorded: 2,
      present: 1,
      late: 0,
      absent: 0,
      excused: 0,
      sick: 1,
    });
    expect(students.find((row) => row.studentId === studentA2)).toMatchObject({
      recorded: 1,
      present: 0,
      late: 1,
      absent: 0,
      excused: 0,
      sick: 0,
    });
    expect(students.find((row) => row.studentId === studentA3)).toMatchObject({
      recorded: 2,
      present: 1,
      late: 0,
      absent: 1,
      excused: 0,
      sick: 0,
    });

    const filtered = await app.inject({
      method: 'GET',
      url: `/v1/attendance/reports/monthly?month=2027-04&classId=${classA1}`,
      headers: bearer(principalAToken),
    });
    expect(filtered.json().data.students).toHaveLength(2);

    const tenantB = await app.inject({
      method: 'GET',
      url: '/v1/attendance/reports/monthly?month=2027-04',
      headers: bearer(adminBToken),
    });
    expect(tenantB.json().data.students).toEqual([
      expect.objectContaining({
        studentId: studentB1,
        recorded: 0,
        present: 0,
        late: 0,
        absent: 0,
      }),
    ]);

    const invalid = await app.inject({
      method: 'GET',
      url: '/v1/attendance/reports/monthly?month=2027-13',
      headers: bearer(principalAToken),
    });
    expect(invalid.statusCode).toBe(400);
  });

  it('mengekspor rekap harian dan bulanan sebagai XLSX dengan audit', async () => {
    const daily = await app.inject({
      method: 'GET',
      url: '/v1/attendance/reports/daily?date=2027-04-01&format=xlsx',
      headers: bearer(principalAToken),
    });
    expect(daily.statusCode).toBe(200);
    expect(daily.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(daily.headers['content-disposition']).toContain('rekap-absensi-harian-2027-04-01.xlsx');
    expect(daily.rawPayload.subarray(0, 2).toString()).toBe('PK');
    const dailyBook = new ExcelJS.Workbook();
    await dailyBook.xlsx.load(daily.rawPayload as never);
    expect(dailyBook.worksheets.map((sheet) => sheet.name)).toEqual([
      'Rekap Harian',
      'Rekap Kelas',
    ]);
    expect(JSON.stringify(dailyBook.getWorksheet('Rekap Harian')?.getSheetValues())).toContain(
      'Siswa A1',
    );
    expect(JSON.stringify(dailyBook.getWorksheet('Rekap Harian')?.getSheetValues())).toContain(
      'Hadir',
    );

    const monthly = await app.inject({
      method: 'GET',
      url: '/v1/attendance/reports/monthly?month=2027-04&format=xlsx',
      headers: bearer(principalAToken),
    });
    expect(monthly.statusCode).toBe(200);
    expect(monthly.headers['content-disposition']).toContain('rekap-absensi-bulanan-2027-04.xlsx');
    const monthlyBook = new ExcelJS.Workbook();
    await monthlyBook.xlsx.load(monthly.rawPayload as never);
    expect(monthlyBook.worksheets.map((sheet) => sheet.name)).toEqual(['Rekap Bulanan']);
    expect(JSON.stringify(monthlyBook.getWorksheet('Rekap Bulanan')?.getSheetValues())).toContain(
      'Siswa A1',
    );

    const audit = await owner.query(
      "select entity_id from audit_logs where school_id = $1 and action = 'attendance.report_exported' order by id",
      [schoolA],
    );
    expect(audit.rows).toEqual([
      { entity_id: 'daily:2027-04-01' },
      { entity_id: 'monthly:2027-04' },
    ]);
  });
});
