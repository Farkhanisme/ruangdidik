import type { Pool, PoolClient } from 'pg';
import { withPlatform, withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { localDateTime } from './protocol.js';

export type AbsentJobSkip = 'BEFORE_ABSENT_AFTER' | 'HOLIDAY' | 'WEEKEND' | 'MONTH_LOCKED';

function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

export interface SchoolAbsentResult {
  schoolId: string;
  date: string;
  inserted: number;
  skipped?: AbsentJobSkip;
}

export interface AbsentJobSummary {
  schools: number;
  inserted: number;
  results: SchoolAbsentResult[];
}

async function runForSchool(
  client: PoolClient,
  schoolId: string,
  now: Date,
): Promise<SchoolAbsentResult> {
  const { rows: settingsRows } = await client.query<{
    timezone: string;
    absent_after: string;
  }>(
    `select sc.timezone,
            coalesce(st.absent_after, time '09:00')::text as absent_after
       from schools sc
       left join attendance_settings st on st.school_id = sc.id
      where sc.id = $1`,
    [schoolId],
  );
  const settings = settingsRows[0];
  if (!settings) {
    throw new DomainError('SCHOOL_NOT_FOUND', 'Sekolah tidak ditemukan', 404);
  }
  const local = localDateTime(now.toISOString(), settings.timezone);
  if (local.time <= settings.absent_after) {
    return { schoolId, date: local.date, inserted: 0, skipped: 'BEFORE_ABSENT_AFTER' };
  }

  const { rows: lockRows } = await client.query(
    "select 1 from attendance_month_locks where month = date_trunc('month', $1::date)::date",
    [local.date],
  );
  if (lockRows[0]) {
    return { schoolId, date: local.date, inserted: 0, skipped: 'MONTH_LOCKED' };
  }

  const { rows: calendarRows } = await client.query<{ kind: string }>(
    'select kind from calendar_days where day = $1',
    [local.date],
  );
  const calendarKind = calendarRows[0]?.kind ?? null;
  if (calendarKind === 'holiday') {
    return { schoolId, date: local.date, inserted: 0, skipped: 'HOLIDAY' };
  }
  if (calendarKind === null && isWeekend(local.date)) {
    return { schoolId, date: local.date, inserted: 0, skipped: 'WEEKEND' };
  }

  const { rows } = await client.query<{ inserted: number; events: number }>(
    `with inserted as (
       insert into attendance_daily
         (school_id, student_id, attendance_date, status, source, note)
       select $1, s.id, $2::date, 'absent', 'system', 'Tidak ada scan hingga batas absen'
         from students s
         join users u on u.id = s.user_id
        where s.status = 'active'
          and u.status = 'active'
          and not exists (
            select 1 from attendance_daily d
             where d.school_id = $1
               and d.student_id = s.id
               and d.attendance_date = $2::date
          )
       on conflict (school_id, student_id, attendance_date) do nothing
       returning id, student_id
     ), events as (
       insert into outbox_events (school_id, type, payload)
       select $1, 'attendance.recorded',
              jsonb_build_object(
                'attendanceDailyId', id,
                'studentId', student_id,
                'attendanceDate', $2::text,
                'status', 'absent',
                'source', 'system',
                'eventUuid', null,
                'checkInAt', null,
                'upgradedFrom', null,
                'origin', 'absent_job'
              )
         from inserted
       returning id
     )
     select (select count(*) from inserted)::int as inserted,
            (select count(*) from events)::int as events`,
    [schoolId, local.date],
  );
  return { schoolId, date: local.date, inserted: rows[0]?.inserted ?? 0 };
}

export async function runAbsentJobForSchool(
  pool: Pool,
  schoolId: string,
  now: Date = new Date(),
): Promise<SchoolAbsentResult> {
  return withTenant(pool, schoolId, (client) => runForSchool(client, schoolId, now));
}

/** Job harian: tandai siswa aktif tanpa absensi sebagai `absent` (source system). */
export async function runAbsentJob(pool: Pool, now: Date = new Date()): Promise<AbsentJobSummary> {
  const schoolIds = await withPlatform(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      "select id from schools where status = 'active' order by id",
    );
    return rows.map((row) => row.id);
  });
  const results: SchoolAbsentResult[] = [];
  for (const schoolId of schoolIds) {
    results.push(await runAbsentJobForSchool(pool, schoolId, now));
  }
  return {
    schools: results.length,
    inserted: results.reduce((sum, row) => sum + row.inserted, 0),
    results,
  };
}
