import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';
import {
  buildDailyAttendanceXlsx,
  buildMonthlyAttendanceXlsx,
  summarizeDailyClasses,
  type DailyAttendanceReport,
  type DailyReportStudent,
  type MonthlyAttendanceReport,
  type MonthlyReportStudent,
} from './report-export.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const dailyQuery = z.object({
  date: z.string().regex(DATE).refine(isValidDate, 'Tanggal tidak valid'),
  classId: z.string().regex(UUID).optional(),
  format: z.enum(['json', 'xlsx']).default('json'),
});

const monthlyQuery = z.object({
  month: z.string().regex(MONTH, 'Format bulan harus YYYY-MM'),
  classId: z.string().regex(UUID).optional(),
  format: z.enum(['json', 'xlsx']).default('json'),
});

interface DailyRawRow {
  student_id: string;
  full_name: string;
  nisn: string | null;
  class_id: string;
  class_name: string;
  academic_year_name: string;
  status: string | null;
  source: string | null;
  check_in_at: string | Date | null;
  note: string | null;
  locked: boolean;
}

interface MonthlyRawRow {
  student_id: string;
  full_name: string;
  nisn: string | null;
  class_id: string;
  class_name: string;
  academic_year_name: string;
  recorded: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  sick: number;
}

const LATEST_ENROLLMENT = `
  join lateral (
    select se.class_id, c.name as class_name, ay.name as academic_year_name
      from student_enrollments se
      join classes c on c.id = se.class_id
      join academic_years ay on ay.id = se.academic_year_id
     where se.student_id = s.id and se.status = 'active'
     order by ay.starts_on desc, se.enrolled_at desc
     limit 1
  ) en on true`;

export interface AttendanceReportDeps {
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

async function authorize(can: Can, request: FastifyRequest) {
  const actor = { schoolId: request.auth.schoolId, userId: request.auth.userId };
  if (!(await can(actor, 'attendance.read'))) {
    throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
  }
  return actor;
}

async function readSchoolName(client: PoolClient, schoolId: string): Promise<string> {
  const { rows } = await client.query<{ name: string }>('select name from schools where id = $1', [
    schoolId,
  ]);
  if (!rows[0]) throw new DomainError('SCHOOL_NOT_FOUND', 'Sekolah tidak ditemukan', 404);
  return rows[0].name;
}

export function registerAttendanceReportRoutes(
  app: FastifyInstance,
  deps: AttendanceReportDeps,
): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/attendance/reports/daily', { preHandler: guard }, async (request, reply) => {
    const query = dailyQuery.safeParse(request.query);
    if (!query.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter rekap harian tidak valid', 400);
    }
    const actor = await authorize(deps.can, request);
    const { date, classId, format } = query.data;

    const report: DailyAttendanceReport = await withTenant(
      deps.pool,
      request.auth.schoolId,
      async (client) => {
        const schoolName = await readSchoolName(client, request.auth.schoolId);
        const { rows } = await client.query<DailyRawRow>(
          `select s.id as student_id, s.full_name, s.nisn,
                  en.class_id, en.class_name, en.academic_year_name,
                  d.status::text as status, d.source::text as source,
                  d.check_in_at, d.note, coalesce(d.locked, false) as locked
             from students s
             ${LATEST_ENROLLMENT}
             left join attendance_daily d
               on d.student_id = s.id and d.attendance_date = $1::date
            where s.status = 'active'
              and ($2::uuid is null or en.class_id = $2)
            order by en.class_name, s.full_name`,
          [date, classId ?? null],
        );
        const students: DailyReportStudent[] = rows.map((row) => ({
          studentId: row.student_id,
          fullName: row.full_name,
          nisn: row.nisn,
          classId: row.class_id,
          className: row.class_name,
          academicYearName: row.academic_year_name,
          status: row.status,
          source: row.source,
          checkInAt: row.check_in_at ? new Date(row.check_in_at).toISOString() : null,
          note: row.note,
          locked: row.locked,
        }));
        return {
          schoolName,
          date,
          classId: classId ?? null,
          classes: summarizeDailyClasses(students),
          students,
        };
      },
    );

    if (format === 'json') return reply.send({ data: report });

    const buffer = await buildDailyAttendanceXlsx(report);
    await withTenant(deps.pool, request.auth.schoolId, (client) =>
      writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.report_exported',
        entityType: 'attendance_report',
        entityId: `daily:${date}`,
        after: { type: 'daily', date, classId: classId ?? null, format: 'xlsx' },
        ...meta(request),
      }),
    );
    return reply
      .header('content-type', XLSX_MIME)
      .header('content-disposition', `attachment; filename="rekap-absensi-harian-${date}.xlsx"`)
      .send(buffer);
  });

  app.get('/v1/attendance/reports/monthly', { preHandler: guard }, async (request, reply) => {
    const query = monthlyQuery.safeParse(request.query);
    if (!query.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter rekap bulanan tidak valid', 400);
    }
    const actor = await authorize(deps.can, request);
    const { month, classId, format } = query.data;
    const monthStart = `${month}-01`;

    const report: MonthlyAttendanceReport = await withTenant(
      deps.pool,
      request.auth.schoolId,
      async (client) => {
        const schoolName = await readSchoolName(client, request.auth.schoolId);
        const { rows } = await client.query<MonthlyRawRow>(
          `select s.id as student_id, s.full_name, s.nisn,
                  en.class_id, en.class_name, en.academic_year_name,
                  count(d.id)::int as recorded,
                  count(d.id) filter (where d.status = 'present')::int as present,
                  count(d.id) filter (where d.status = 'late')::int as late,
                  count(d.id) filter (where d.status = 'absent')::int as absent,
                  count(d.id) filter (where d.status = 'excused')::int as excused,
                  count(d.id) filter (where d.status = 'sick')::int as sick
             from students s
             ${LATEST_ENROLLMENT}
             left join attendance_daily d
               on d.student_id = s.id
              and d.attendance_date >= $1::date
              and d.attendance_date < ($1::date + interval '1 month')
            where s.status = 'active'
              and ($2::uuid is null or en.class_id = $2)
            group by s.id, en.class_id, en.class_name, en.academic_year_name
            order by en.class_name, s.full_name`,
          [monthStart, classId ?? null],
        );
        const students: MonthlyReportStudent[] = rows.map((row) => ({
          studentId: row.student_id,
          fullName: row.full_name,
          nisn: row.nisn,
          classId: row.class_id,
          className: row.class_name,
          academicYearName: row.academic_year_name,
          recorded: row.recorded,
          present: row.present,
          late: row.late,
          absent: row.absent,
          excused: row.excused,
          sick: row.sick,
        }));
        return { schoolName, month, classId: classId ?? null, students };
      },
    );

    if (format === 'json') return reply.send({ data: report });

    const buffer = await buildMonthlyAttendanceXlsx(report);
    await withTenant(deps.pool, request.auth.schoolId, (client) =>
      writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.report_exported',
        entityType: 'attendance_report',
        entityId: `monthly:${month}`,
        after: { type: 'monthly', month, classId: classId ?? null, format: 'xlsx' },
        ...meta(request),
      }),
    );
    return reply
      .header('content-type', XLSX_MIME)
      .header('content-disposition', `attachment; filename="rekap-absensi-bulanan-${month}.xlsx"`)
      .send(buffer);
  });
}
