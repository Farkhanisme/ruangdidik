import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { withTenant, resolveAttendanceSchoolId } from '../db.js';
import { DomainError } from '../errors.js';
import { decryptDeviceSecret } from './crypto.js';
import {
  DEVICE_BATCH_MAX_EVENTS,
  classifyArrival,
  isEventTooOld,
  isFreshDeviceTimestamp,
  localDateTime,
  parseDeviceTimestamp,
  verifyDeviceBatchSignature,
} from './protocol.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const eventSchema = z.object({
  eventUuid: z.string().regex(UUID),
  qrToken: z.string().min(1).max(200),
  capturedAt: z.string().datetime({ offset: true }),
  source: z.enum(['qr', 'face']).default('qr'),
  matchScore: z.number().min(0).max(1).nullable().optional(),
});

const batchBody = z.object({
  deviceSerial: z.string().trim().min(1).max(100),
  batchId: z.string().regex(UUID),
  firmwareVersion: z.string().trim().min(1).max(100).optional(),
  events: z.array(eventSchema).min(1).max(DEVICE_BATCH_MAX_EVENTS),
});

type BatchEvent = z.infer<typeof eventSchema>;
type EventResult = 'accepted' | 'duplicate' | 'unknown' | 'rejected';

interface DeviceAuthRow {
  id: string;
  serial: string;
  status: string;
  secret_ciphertext: string;
}

interface SchoolSettings {
  status: string;
  timezone: string;
  late_after: string;
  absent_after: string;
}

interface EventOutcome {
  eventUuid: string;
  result: EventResult;
  reason?: string;
  attendanceStatus?: 'present' | 'late';
  studentName?: string;
}

export interface AttendanceIotDeps {
  pool: Pool;
  deviceSecretKey: Buffer;
}

const rawBodies = new WeakMap<object, string>();

function headerValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

async function insertEvent(
  client: PoolClient,
  input: {
    schoolId: string;
    deviceId: string;
    event: BatchEvent;
    studentId: string | null;
    result: EventResult;
    raw: Record<string, unknown>;
  },
): Promise<{ id: string } | null> {
  const { rows } = await client.query<{ id: string }>(
    `insert into attendance_events
       (school_id, device_id, event_uuid, student_id, qr_token, captured_at,
        source, match_score, result, raw)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
     on conflict (school_id, device_id, event_uuid) do nothing
     returning id`,
    [
      input.schoolId,
      input.deviceId,
      input.event.eventUuid,
      input.studentId,
      input.event.qrToken,
      input.event.capturedAt,
      input.event.source,
      input.event.matchScore ?? null,
      input.result,
      JSON.stringify(input.raw),
    ],
  );
  return rows[0] ?? null;
}

async function markEventResult(
  client: PoolClient,
  eventId: string,
  result: EventResult,
  reason: string,
): Promise<void> {
  await client.query(
    `update attendance_events
        set result = $1,
            raw = coalesce(raw, '{}'::jsonb) || jsonb_build_object('reason', $2::text)
      where id = $3`,
    [result, reason, eventId],
  );
}

async function recordAttendanceEvent(
  client: PoolClient,
  input: {
    schoolId: string;
    deviceId: string;
    event: BatchEvent;
    settings: SchoolSettings;
    calendarCache: Map<string, string | null>;
    nowMs: number;
  },
): Promise<EventOutcome> {
  const { event } = input;
  const raw = { source: event.source, matchScore: event.matchScore ?? null };

  const precheck = async (
    result: 'unknown' | 'rejected',
    reason: string,
    studentId: string | null = null,
    studentName?: string,
  ): Promise<EventOutcome> => {
    const stored = await insertEvent(client, {
      schoolId: input.schoolId,
      deviceId: input.deviceId,
      event,
      studentId,
      result,
      raw: { ...raw, reason },
    });
    if (!stored) {
      return {
        eventUuid: event.eventUuid,
        result: 'duplicate',
        ...(studentName ? { studentName } : {}),
      };
    }
    return {
      eventUuid: event.eventUuid,
      result,
      reason,
      ...(studentName ? { studentName } : {}),
    };
  };

  if (event.source !== 'qr') return precheck('rejected', 'SOURCE_UNSUPPORTED');
  if (isEventTooOld(event.capturedAt, input.nowMs)) {
    return precheck('rejected', 'EVENT_TOO_OLD');
  }

  const local = localDateTime(event.capturedAt, input.settings.timezone);
  let calendarKind = input.calendarCache.get(local.date);
  if (calendarKind === undefined) {
    const { rows } = await client.query<{ kind: string }>(
      'select kind from calendar_days where day = $1',
      [local.date],
    );
    calendarKind = rows[0]?.kind ?? null;
    input.calendarCache.set(local.date, calendarKind);
  }
  if (calendarKind === 'holiday') return precheck('rejected', 'HOLIDAY');

  const { rows: students } = await client.query<{
    id: string;
    full_name: string;
    status: string;
    user_status: string;
  }>(
    `select s.id, s.full_name, s.status, u.status as user_status
       from students s
       join users u on u.id = s.user_id
      where s.qr_token = $1`,
    [event.qrToken],
  );
  const student = students[0];
  if (!student) return precheck('unknown', 'QR_UNKNOWN');
  if (student.status !== 'active' || student.user_status !== 'active') {
    return precheck('rejected', 'STUDENT_INACTIVE', student.id, student.full_name);
  }

  const inserted = await insertEvent(client, {
    schoolId: input.schoolId,
    deviceId: input.deviceId,
    event,
    studentId: student.id,
    result: 'accepted',
    raw,
  });
  if (!inserted) {
    return { eventUuid: event.eventUuid, result: 'duplicate', studentName: student.full_name };
  }

  const arrival = classifyArrival(
    local.time,
    input.settings.late_after,
    input.settings.absent_after,
  );
  const insertedDaily = await client.query<{ id: string }>(
    `insert into attendance_daily
       (school_id, student_id, attendance_date, status, check_in_at, source, device_id, note)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (school_id, student_id, attendance_date) do nothing
     returning id`,
    [
      input.schoolId,
      student.id,
      local.date,
      arrival.status,
      event.capturedAt,
      event.source,
      input.deviceId,
      arrival.note,
    ],
  );

  let dailyId = insertedDaily.rows[0]?.id;
  let upgradedFrom: string | null = null;
  if (!dailyId) {
    const { rows: existingRows } = await client.query<{
      id: string;
      source: string;
      locked: boolean;
    }>(
      `select id, source, locked
         from attendance_daily
        where student_id = $1 and attendance_date = $2
        for update`,
      [student.id, local.date],
    );
    const existing = existingRows[0];
    if (!existing) throw new Error('attendance_daily conflict row tidak ditemukan');
    if (existing.locked) {
      await markEventResult(client, inserted.id, 'rejected', 'ATTENDANCE_LOCKED');
      return {
        eventUuid: event.eventUuid,
        result: 'rejected',
        reason: 'ATTENDANCE_LOCKED',
        studentName: student.full_name,
      };
    }
    if (existing.source !== 'system') {
      await markEventResult(client, inserted.id, 'duplicate', 'ALREADY_RECORDED');
      return {
        eventUuid: event.eventUuid,
        result: 'duplicate',
        studentName: student.full_name,
      };
    }
    upgradedFrom = existing.source;
    const { rows: updatedRows } = await client.query<{ id: string }>(
      `update attendance_daily
          set status = $1, check_in_at = $2, source = $3, device_id = $4, note = $5
        where id = $6 and locked = false
        returning id`,
      [arrival.status, event.capturedAt, event.source, input.deviceId, arrival.note, existing.id],
    );
    dailyId = updatedRows[0]?.id;
    if (!dailyId) {
      await markEventResult(client, inserted.id, 'rejected', 'ATTENDANCE_LOCKED');
      return {
        eventUuid: event.eventUuid,
        result: 'rejected',
        reason: 'ATTENDANCE_LOCKED',
        studentName: student.full_name,
      };
    }
  }

  await client.query(
    `insert into outbox_events (school_id, type, payload)
     values ($1, 'attendance.recorded', $2::jsonb)`,
    [
      input.schoolId,
      JSON.stringify({
        attendanceDailyId: dailyId,
        studentId: student.id,
        attendanceDate: local.date,
        status: arrival.status,
        source: event.source,
        deviceId: input.deviceId,
        eventUuid: event.eventUuid,
        checkInAt: event.capturedAt,
        upgradedFrom,
      }),
    ],
  );

  return {
    eventUuid: event.eventUuid,
    result: 'accepted',
    attendanceStatus: arrival.status,
    studentName: student.full_name,
  };
}

export function registerAttendanceIotRoutes(app: FastifyInstance, deps: AttendanceIotDeps): void {
  if (deps.deviceSecretKey.length !== 32) {
    throw new Error('deviceSecretKey harus 32 byte');
  }

  app.post(
    '/v1/iot/attendance/batch',
    {
      bodyLimit: 128 * 1024,
      preParsing: async (request, _reply, payload) => {
        const chunks: Buffer[] = [];
        for await (const chunk of payload) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
        }
        const raw = Buffer.concat(chunks);
        rawBodies.set(request, raw.toString('utf8'));
        return Readable.from(raw);
      },
    },
    async (request: FastifyRequest, reply) => {
      const parsed = batchBody.safeParse(request.body);
      if (!parsed.success) {
        throw new DomainError('VALIDATION_ERROR', 'Data batch absensi tidak valid', 400);
      }
      const input = parsed.data;
      const timestampHeader = headerValue(request.headers['x-device-timestamp']);
      const signature = headerValue(request.headers['x-device-key']);
      if (!timestampHeader || !signature) {
        throw new DomainError(
          'DEVICE_AUTH_REQUIRED',
          'Header X-Device-Timestamp dan X-Device-Key wajib diisi',
          401,
        );
      }
      const timestamp = parseDeviceTimestamp(timestampHeader);
      if (timestamp === null || !isFreshDeviceTimestamp(timestamp)) {
        throw new DomainError(
          'DEVICE_TIMESTAMP_INVALID',
          'Timestamp perangkat di luar batas 5 menit',
          401,
        );
      }
      const rawBody = rawBodies.get(request);
      if (rawBody === undefined) {
        throw new DomainError('VALIDATION_ERROR', 'Body batch absensi tidak valid', 400);
      }

      const schoolId = await resolveAttendanceSchoolId(deps.pool, input.deviceSerial);
      if (!schoolId) {
        throw new DomainError('DEVICE_UNAUTHORIZED', 'Perangkat tidak terautentikasi', 401);
      }

      const data = await withTenant(deps.pool, schoolId, async (client) => {
        const { rows: devices } = await client.query<DeviceAuthRow>(
          `select id, serial, status, secret_ciphertext
             from attendance_devices
            where serial = $1
            for update`,
          [input.deviceSerial],
        );
        const device = devices[0];
        if (!device) {
          throw new DomainError('DEVICE_UNAUTHORIZED', 'Perangkat tidak terautentikasi', 401);
        }
        let secret: string;
        try {
          secret = decryptDeviceSecret(device.secret_ciphertext, deps.deviceSecretKey);
        } catch {
          throw new DomainError('DEVICE_UNAUTHORIZED', 'Perangkat tidak terautentikasi', 401);
        }
        if (
          !verifyDeviceBatchSignature(secret, device.serial, timestampHeader, rawBody, signature)
        ) {
          throw new DomainError('DEVICE_UNAUTHORIZED', 'Tanda tangan perangkat tidak valid', 401);
        }
        if (device.status !== 'active') {
          throw new DomainError('DEVICE_INACTIVE', 'Perangkat tidak aktif', 403);
        }

        const { rows: schoolRows } = await client.query<SchoolSettings>(
          `select sc.status, sc.timezone,
                  coalesce(st.late_after, time '07:15')::text as late_after,
                  coalesce(st.absent_after, time '09:00')::text as absent_after
             from schools sc
             left join attendance_settings st on st.school_id = sc.id
            where sc.id = $1`,
          [schoolId],
        );
        const settings = schoolRows[0];
        if (!settings) {
          throw new DomainError('DEVICE_UNAUTHORIZED', 'Perangkat tidak terautentikasi', 401);
        }
        if (settings.status !== 'active') {
          throw new DomainError('SCHOOL_SUSPENDED', 'Sekolah tidak aktif', 403);
        }

        await client.query(
          `update attendance_devices
              set last_seen_at = now(),
                  firmware_version = coalesce($2, firmware_version)
            where id = $1`,
          [device.id, input.firmwareVersion ?? null],
        );

        const calendarCache = new Map<string, string | null>();
        const results: EventOutcome[] = [];
        const nowMs = Date.now();
        for (const event of input.events) {
          results.push(
            await recordAttendanceEvent(client, {
              schoolId,
              deviceId: device.id,
              event,
              settings,
              calendarCache,
              nowMs,
            }),
          );
        }
        return { batchId: input.batchId, results };
      });

      return reply.send({ data });
    },
  );
}
