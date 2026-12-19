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
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function isValidDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

const daySchema = z.string().regex(DATE).refine(isValidDate, 'Tanggal tidak valid');
const timeSchema = z.string().regex(TIME, 'Format waktu harus HH:mm');

const settingsBody = z
  .object({
    timezone: z
      .string()
      .min(1)
      .max(64)
      .refine(isValidTimezone, 'Zona waktu tidak dikenal')
      .optional(),
    checkInOpen: timeSchema.optional(),
    lateAfter: timeSchema.optional(),
    absentAfter: timeSchema.optional(),
    faceThreshold: z.number().min(0).max(1).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Tidak ada perubahan' });

const calendarQuery = z.object({
  from: daySchema.optional(),
  to: daySchema.optional(),
});

const calendarBody = z.object({
  kind: z.enum(['school_day', 'holiday', 'event']),
  name: z.string().trim().max(200).nullable().optional(),
});

const dayParams = z.object({ day: daySchema });

interface SettingsRow {
  timezone: string;
  check_in_open: string;
  late_after: string;
  absent_after: string;
  face_threshold: number;
}

interface CalendarRow {
  id: string;
  day: string;
  kind: string;
  name: string | null;
}

export interface AttendanceSettingsDeps {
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

async function readSettings(client: PoolClient, schoolId: string): Promise<SettingsRow> {
  const { rows } = await client.query<SettingsRow>(
    `select sc.timezone,
            coalesce(to_char(st.check_in_open, 'HH24:MI'), '06:00') as check_in_open,
            coalesce(to_char(st.late_after, 'HH24:MI'), '07:15') as late_after,
            coalesce(to_char(st.absent_after, 'HH24:MI'), '09:00') as absent_after,
            coalesce(st.face_threshold, 0.720)::float8 as face_threshold
       from schools sc
       left join attendance_settings st on st.school_id = sc.id
      where sc.id = $1`,
    [schoolId],
  );
  if (!rows[0]) throw new DomainError('SCHOOL_NOT_FOUND', 'Sekolah tidak ditemukan', 404);
  return rows[0];
}

export function registerAttendanceSettingsRoutes(
  app: FastifyInstance,
  deps: AttendanceSettingsDeps,
): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/attendance/settings', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'attendance.read');
    const data = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      readSettings(client, request.auth.schoolId),
    );
    return reply.send({ data });
  });

  app.patch('/v1/attendance/settings', { preHandler: guard }, async (request, reply) => {
    const parsed = settingsBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Pengaturan absensi tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'attendance.manage');
    const input = parsed.data;

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const before = await readSettings(client, request.auth.schoolId);
      const next: SettingsRow = {
        timezone: input.timezone ?? before.timezone,
        check_in_open: input.checkInOpen ?? before.check_in_open,
        late_after: input.lateAfter ?? before.late_after,
        absent_after: input.absentAfter ?? before.absent_after,
        face_threshold: input.faceThreshold ?? before.face_threshold,
      };
      if (!(next.check_in_open < next.late_after && next.late_after < next.absent_after)) {
        throw new DomainError(
          'INVALID_ATTENDANCE_TIME',
          'Urutan waktu harus checkInOpen < lateAfter < absentAfter',
          400,
        );
      }

      await client.query(
        `insert into attendance_settings
           (school_id, check_in_open, late_after, absent_after, face_threshold)
         values ($1, $2::time, $3::time, $4::time, $5)
         on conflict (school_id) do update
           set check_in_open = excluded.check_in_open,
               late_after = excluded.late_after,
               absent_after = excluded.absent_after,
               face_threshold = excluded.face_threshold`,
        [
          request.auth.schoolId,
          next.check_in_open,
          next.late_after,
          next.absent_after,
          next.face_threshold,
        ],
      );
      if (next.timezone !== before.timezone) {
        await client.query('update schools set timezone = $1 where id = $2', [
          next.timezone,
          request.auth.schoolId,
        ]);
      }
      const after = await readSettings(client, request.auth.schoolId);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.settings_updated',
        entityType: 'attendance_settings',
        entityId: request.auth.schoolId,
        before,
        after,
        ...meta(request),
      });
      return after;
    });
    return reply.send({ data });
  });

  app.get('/v1/attendance/calendar', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'attendance.read');
    const query = calendarQuery.safeParse(request.query);
    if (!query.success) {
      throw new DomainError('VALIDATION_ERROR', 'Filter kalender tidak valid', 400);
    }
    if (query.data.from && query.data.to && query.data.from > query.data.to) {
      throw new DomainError('INVALID_RANGE', 'Tanggal mulai harus sebelum tanggal selesai', 400);
    }
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<CalendarRow>(
        `select id, day::text, kind, name
           from calendar_days
          where ($1::date is null or day >= $1::date)
            and ($2::date is null or day <= $2::date)
          order by day
          limit 500`,
        [query.data.from ?? null, query.data.to ?? null],
      );
      return rows;
    });
    return reply.send({ data, meta: { count: data.length } });
  });

  app.put('/v1/attendance/calendar/:day', { preHandler: guard }, async (request, reply) => {
    const parsed = dayParams.safeParse(request.params);
    const body = calendarBody.safeParse(request.body);
    if (!parsed.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data kalender tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'attendance.manage');

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const before = await client.query<CalendarRow>(
        'select id, day::text, kind, name from calendar_days where day = $1',
        [parsed.data.day],
      );
      const { rows } = await client.query<CalendarRow>(
        `insert into calendar_days (school_id, day, kind, name)
         values ($1, $2::date, $3, $4)
         on conflict (school_id, day) do update
           set kind = excluded.kind, name = excluded.name
         returning id, day::text, kind, name`,
        [request.auth.schoolId, parsed.data.day, body.data.kind, body.data.name ?? null],
      );
      const saved = rows[0]!;
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.calendar_updated',
        entityType: 'calendar_day',
        entityId: parsed.data.day,
        before: before.rows[0] ?? null,
        after: saved,
        ...meta(request),
      });
      return { saved, created: !before.rows[0] };
    });
    return reply.status(result.created ? 201 : 200).send({ data: result.saved });
  });

  app.delete('/v1/attendance/calendar/:day', { preHandler: guard }, async (request, reply) => {
    const parsed = dayParams.safeParse(request.params);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Tanggal tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'attendance.manage');

    const removed = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<CalendarRow>(
        'delete from calendar_days where day = $1 returning id, day::text, kind, name',
        [parsed.data.day],
      );
      const row = rows[0];
      if (!row)
        throw new DomainError('CALENDAR_DAY_NOT_FOUND', 'Hari kalender tidak ditemukan', 404);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.calendar_deleted',
        entityType: 'calendar_day',
        entityId: parsed.data.day,
        before: row,
        ...meta(request),
      });
      return row;
    });
    return reply.send({ data: removed });
  });
}
