import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ['present', 'late', 'absent', 'excused', 'sick'] as const;

function isValidDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const daySchema = z.string().regex(DATE).refine(isValidDate, 'Tanggal tidak valid');
const monthSchema = z.string().regex(MONTH, 'Format bulan harus YYYY-MM');

const correctionBody = z.object({
  studentId: z.string().regex(UUID),
  date: daySchema,
  status: z.enum(STATUSES),
  reason: z.string().trim().min(1).max(500),
});

const monthParams = z.object({ month: monthSchema });

const DAILY_COLUMNS = `id, student_id, attendance_date::text, status, check_in_at, source,
  device_id, note, locked, created_at, updated_at`;

interface DailyRow {
  id: string;
  student_id: string;
  attendance_date: string;
  status: string;
  check_in_at: string | null;
  source: string;
  device_id: string | null;
  note: string | null;
  locked: boolean;
  created_at: string;
  updated_at: string;
}

interface CorrectionRow {
  id: string;
  old_status: string;
  new_status: string;
  reason: string;
  requested_by: string;
  approved_by: string | null;
  created_at: string;
}

interface LockRow {
  month: string;
  locked_by: string | null;
  locked_by_name: string | null;
  locked_at: string;
}

export interface AttendanceCorrectionDeps {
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

async function readLock(client: PoolClient, monthDate: string): Promise<LockRow | undefined> {
  const { rows } = await client.query<LockRow>(
    `select to_char(l.month, 'YYYY-MM') as month,
            l.locked_by, u.full_name as locked_by_name, l.locked_at
       from attendance_month_locks l
       left join users u on u.id = l.locked_by
      where l.month = $1::date`,
    [monthDate],
  );
  return rows[0];
}

export function registerAttendanceCorrectionRoutes(
  app: FastifyInstance,
  deps: AttendanceCorrectionDeps,
): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.post('/v1/attendance/corrections', { preHandler: guard }, async (request, reply) => {
    const parsed = correctionBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data koreksi absensi tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'attendance.correct');
    const input = parsed.data;

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const student = await client.query('select 1 from students where id = $1', [input.studentId]);
      if (!student.rowCount) {
        throw new DomainError('STUDENT_NOT_FOUND', 'Siswa tidak ditemukan', 404);
      }
      const lockedMonth = await client.query(
        `select 1 from attendance_month_locks
          where month = date_trunc('month', $1::date)::date`,
        [input.date],
      );
      if (lockedMonth.rowCount) {
        throw new DomainError('ATTENDANCE_LOCKED', 'Bulan absensi sudah dikunci', 409);
      }

      const existing = await client.query<DailyRow>(
        `select ${DAILY_COLUMNS}
           from attendance_daily
          where student_id = $1 and attendance_date = $2::date
          for update`,
        [input.studentId, input.date],
      );
      const before = existing.rows[0];
      if (before?.locked) {
        throw new DomainError('ATTENDANCE_LOCKED', 'Data absensi sudah dikunci', 409);
      }

      let daily: DailyRow;
      if (before) {
        const { rows } = await client.query<DailyRow>(
          `update attendance_daily
              set status = $1, source = 'manual', note = $2
            where id = $3
            returning ${DAILY_COLUMNS}`,
          [input.status, input.reason, before.id],
        );
        daily = rows[0]!;
      } else {
        const { rows } = await client.query<DailyRow>(
          `insert into attendance_daily
             (school_id, student_id, attendance_date, status, source, note)
           values ($1, $2, $3::date, $4, 'manual', $5)
           returning ${DAILY_COLUMNS}`,
          [request.auth.schoolId, input.studentId, input.date, input.status, input.reason],
        );
        daily = rows[0]!;
      }

      // Tanpa baris sebelumnya, absensi dianggap absen sebagai status awal koreksi.
      const oldStatus = before?.status ?? 'absent';
      const correctionResult = await client.query<CorrectionRow>(
        `insert into attendance_corrections
           (school_id, attendance_daily_id, old_status, new_status, reason, requested_by, approved_by)
         values ($1, $2, $3, $4, $5, $6, $6)
         returning id, old_status, new_status, reason, requested_by, approved_by, created_at`,
        [request.auth.schoolId, daily.id, oldStatus, input.status, input.reason, actor.userId],
      );
      const correction = correctionResult.rows[0]!;

      await client.query(
        `insert into outbox_events (school_id, type, payload)
         values ($1, 'attendance.recorded', $2::jsonb)`,
        [
          request.auth.schoolId,
          JSON.stringify({
            attendanceDailyId: daily.id,
            studentId: input.studentId,
            attendanceDate: input.date,
            status: daily.status,
            source: 'manual',
            deviceId: daily.device_id,
            eventUuid: null,
            checkInAt: daily.check_in_at,
            upgradedFrom: before?.source ?? null,
            origin: 'correction',
            correctionId: correction.id,
          }),
        ],
      );

      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.corrected',
        entityType: 'attendance_daily',
        entityId: daily.id,
        before: before ? { status: before.status, source: before.source, note: before.note } : null,
        after: {
          status: daily.status,
          source: daily.source,
          note: daily.note,
          reason: input.reason,
          correctionId: correction.id,
        },
        ...meta(request),
      });

      return { daily, correction };
    });

    return reply.status(201).send({ data });
  });

  app.get('/v1/attendance/month-locks', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'attendance.read');
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<LockRow>(
        `select to_char(l.month, 'YYYY-MM') as month,
                l.locked_by, u.full_name as locked_by_name, l.locked_at
           from attendance_month_locks l
           left join users u on u.id = l.locked_by
          order by l.month desc`,
      );
      return rows;
    });
    return reply.send({ data });
  });

  app.post('/v1/attendance/month-locks/:month', { preHandler: guard }, async (request, reply) => {
    const parsed = monthParams.safeParse(request.params);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Format bulan tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'attendance.manage');
    const monthDate = `${parsed.data.month}-01`;

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const inserted = await client.query(
        `insert into attendance_month_locks (school_id, month, locked_by)
         values ($1, $2::date, $3)
         on conflict (school_id, month) do nothing
         returning month`,
        [request.auth.schoolId, monthDate, actor.userId],
      );
      const lockedDaily = await client.query(
        `update attendance_daily
            set locked = true
          where attendance_date >= $1::date
            and attendance_date < ($1::date + interval '1 month')
            and locked = false`,
        [monthDate],
      );
      const lock = await readLock(client, monthDate);
      const created = Boolean(inserted.rowCount);
      if (created) {
        await writeAudit(client, {
          schoolId: request.auth.schoolId,
          actorUserId: actor.userId,
          action: 'attendance.month_locked',
          entityType: 'attendance_month',
          entityId: parsed.data.month,
          after: lock,
          ...meta(request),
        });
      }
      return { lock, created, dailyLocked: lockedDaily.rowCount ?? 0 };
    });

    return reply.status(result.created ? 201 : 200).send({ data: result.lock });
  });

  app.delete('/v1/attendance/month-locks/:month', { preHandler: guard }, async (request, reply) => {
    const parsed = monthParams.safeParse(request.params);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Format bulan tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'attendance.manage');
    const monthDate = `${parsed.data.month}-01`;

    const before = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const existing = await readLock(client, monthDate);
      if (!existing) {
        throw new DomainError('ATTENDANCE_MONTH_NOT_LOCKED', 'Bulan absensi belum dikunci', 404);
      }
      await client.query('delete from attendance_month_locks where month = $1::date', [monthDate]);
      await client.query(
        `update attendance_daily
            set locked = false
          where attendance_date >= $1::date
            and attendance_date < ($1::date + interval '1 month')
            and locked = true`,
        [monthDate],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.month_unlocked',
        entityType: 'attendance_month',
        entityId: parsed.data.month,
        before: existing,
        ...meta(request),
      });
      return existing;
    });

    return reply.send({ data: before });
  });
}
