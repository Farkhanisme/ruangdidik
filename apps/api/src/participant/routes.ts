import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { requireAuth } from '../auth/guard.js';
import type { PackagePayload } from '../exams/package.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ParticipantDeps {
  pool: Pool;
  secret: string;
}

interface ParticipantRow {
  participant_id: string;
  status: string;
  server_deadline_at: string | null;
  shuffle_seed: string | null;
  exam_id: string;
  title: string;
  duration_minutes: number;
  scheduled_start_at: string;
  scheduled_end_at: string;
  subject_code: string;
  subject_name: string;
  version: number | null;
  checksum: string | null;
  signature: string | null;
  question_count: number | null;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

async function studentIdOf(pool: Pool, schoolId: string, userId: string): Promise<string> {
  return withTenant(pool, schoolId, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from students where user_id = $1',
      [userId],
    );
    if (!rows[0]) {
      throw new DomainError('NOT_STUDENT', 'Akun ini bukan akun siswa', 403);
    }
    return rows[0].id;
  });
}

const EVENT_TYPES = [
  'app_background',
  'app_foreground',
  'screen_off',
  'screenshot_attempt',
  'clock_tamper',
  'duplicate_session',
  'network_lost',
  'network_restored',
  'device_changed',
] as const;

const eventsBody = z.object({
  events: z
    .array(
      z.object({
        eventUuid: z.string().uuid(),
        type: z.enum(EVENT_TYPES),
        occurredAt: z.string().datetime({ offset: true }),
        meta: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .min(1)
    .max(50),
});

const BASE_SELECT = `
  select ep.id as participant_id, ep.status, ep.server_deadline_at, ep.shuffle_seed,
         e.id as exam_id, e.title, e.duration_minutes, e.scheduled_start_at, e.scheduled_end_at,
         s.code as subject_code, s.name as subject_name,
         v.version, v.checksum, v.signature, v.question_count
    from exam_participants ep
    join exams e on e.id = ep.exam_id
    join subjects s on s.id = e.subject_id
    left join exam_package_versions v on v.id = ep.package_version_id
   where ep.student_id = $1`;

export function registerParticipantRoutes(app: FastifyInstance, deps: ParticipantDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/participant/exams', { preHandler: guard }, async (request, reply) => {
    const studentId = await studentIdOf(deps.pool, request.auth.schoolId, request.auth.userId);
    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<ParticipantRow>(
        `${BASE_SELECT} and e.status = 'published' order by e.scheduled_start_at`,
        [studentId],
      );
      return rows;
    });

    return reply.send({
      data: rows.map((row) => ({
        examId: row.exam_id,
        title: row.title,
        subjectCode: row.subject_code,
        subjectName: row.subject_name,
        durationMinutes: row.duration_minutes,
        scheduledStartAt: row.scheduled_start_at,
        scheduledEndAt: row.scheduled_end_at,
        participantStatus: row.status,
        serverDeadlineAt: row.server_deadline_at,
        packageVersion: row.version,
        checksum: row.checksum,
      })),
      meta: { serverNow: new Date().toISOString() },
    });
  });

  app.get('/v1/participant/exams/:id/package', { preHandler: guard }, async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id || !UUID.test(params.id)) {
      throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);
    }
    const studentId = await studentIdOf(deps.pool, request.auth.schoolId, request.auth.userId);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<ParticipantRow & { answer_key: PackagePayload }>(
        `${BASE_SELECT.replace(
          'v.version, v.checksum, v.signature, v.question_count',
          'v.version, v.checksum, v.signature, v.question_count, v.answer_key',
        )}
             and ep.exam_id = $2`,
        [studentId, params.id],
      );
      const row = rows[0];
      if (!row)
        throw new DomainError('PARTICIPANT_NOT_FOUND', 'Ujian tidak ditemukan untuk akun ini', 404);
      if (row.status === 'void' || row.status === 'expired') {
        throw new DomainError(
          'PARTICIPANT_INACTIVE',
          'Status peserta tidak mengizinkan unduh',
          409,
        );
      }
      if (!row.answer_key || row.version === null) {
        throw new DomainError('PACKAGE_MISSING', 'Paket ujian belum tersedia', 409);
      }

      const payload = row.answer_key;
      const published = {
        exam: payload.exam,
        classes: payload.classes,
        // Kunci jawaban tidak pernah dikirim ke perangkat siswa.
        questions: payload.questions.map((question) => ({
          ...question,
          options: question.options.map((option) => ({
            id: option.id,
            label: option.label,
            contentText: option.contentText,
            contentMediaId: option.contentMediaId,
          })),
        })),
        participant: {
          id: row.participant_id,
          status: row.status,
          shuffleSeed: row.shuffle_seed,
          serverDeadlineAt: row.server_deadline_at,
        },
        package: {
          version: row.version,
          checksum: row.checksum,
          signature: row.signature,
          questionCount: row.question_count,
        },
      };
      // Raw diverifikasi perangkat dengan SHA-256; checksum DB menutup kunci jawaban.
      const raw = JSON.stringify(published);
      return {
        ...published,
        raw,
        contentChecksum: sha256(raw),
        serverNow: new Date().toISOString(),
      };
    });

    return reply.send({ data });
  });

  app.post('/v1/participant/exams/:id/session', { preHandler: guard }, async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id || !UUID.test(params.id)) {
      throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);
    }
    const studentId = await studentIdOf(deps.pool, request.auth.schoolId, request.auth.userId);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<ParticipantRow>(
        `${BASE_SELECT} and ep.exam_id = $2 for update of ep`,
        [studentId, params.id],
      );
      const row = rows[0];
      if (!row)
        throw new DomainError('PARTICIPANT_NOT_FOUND', 'Ujian tidak ditemukan untuk akun ini', 404);
      if (row.status === 'submitted') {
        throw new DomainError('ALREADY_SUBMITTED', 'Ujian sudah dikumpulkan', 409);
      }
      if (row.status === 'void' || row.status === 'expired') {
        throw new DomainError(
          'PARTICIPANT_INACTIVE',
          'Status peserta tidak mengizinkan mulai',
          409,
        );
      }
      if (row.version === null || row.checksum === null) {
        throw new DomainError('PACKAGE_MISSING', 'Paket ujian belum tersedia', 409);
      }

      const now = new Date();
      const start = new Date(row.scheduled_start_at);
      const end = new Date(row.scheduled_end_at);
      if (now >= end) throw new DomainError('EXAM_CLOSED', 'Waktu ujian sudah berakhir', 409);
      if (now < start) {
        throw new DomainError('EXAM_NOT_STARTED', 'Ujian belum dimulai', 409);
      }

      const byDuration = new Date(now.getTime() + row.duration_minutes * 60_000);
      const deadline = byDuration < end ? byDuration : end;

      // Token baru setiap kali sesi dimulai ulang; hash disimpan, token hanya
      // dikembalikan sekali ke perangkat.
      const token = randomBytes(32).toString('base64url');
      await client.query(
        `update exam_participants
              set status = 'started',
                  started_at = coalesce(started_at, now()),
                  server_deadline_at = $2,
                  session_token_hash = $3,
                  last_seen_at = now()
            where id = $1`,
        [row.participant_id, deadline.toISOString(), sha256(token)],
      );

      return {
        sessionToken: token,
        serverNow: now.toISOString(),
        serverDeadlineAt: deadline.toISOString(),
        scheduledEndAt: row.scheduled_end_at,
        checksum: row.checksum,
        shuffleSeed: row.shuffle_seed,
      };
    });

    return reply.send({ data });
  });

  app.post('/v1/participant/exams/:id/events', { preHandler: guard }, async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id || !UUID.test(params.id)) {
      throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);
    }
    const parsed = eventsBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data event tidak valid', 400);
    }
    const studentId = await studentIdOf(deps.pool, request.auth.schoolId, request.auth.userId);

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows: participants } = await client.query<{ id: string }>(
        'select id from exam_participants where exam_id = $1 and student_id = $2',
        [params.id, studentId],
      );
      const participant = participants[0];
      if (!participant) {
        throw new DomainError('PARTICIPANT_NOT_FOUND', 'Ujian tidak ditemukan untuk akun ini', 404);
      }

      let accepted = 0;
      let duplicates = 0;
      for (const event of parsed.data.events) {
        const { rowCount } = await client.query(
          `insert into exam_events (school_id, participant_id, event_uuid, type, occurred_at, meta)
             values ($1, $2, $3, $4, $5, $6)
             on conflict (school_id, participant_id, event_uuid) do nothing`,
          [
            request.auth.schoolId,
            participant.id,
            event.eventUuid,
            event.type,
            event.occurredAt,
            event.meta ? JSON.stringify(event.meta) : null,
          ],
        );
        if (rowCount) accepted += 1;
        else duplicates += 1;
      }
      return { accepted, duplicates };
    });

    return reply.status(201).send({ data: result });
  });
}
