import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { withTenant } from '../db.js';
import { writeAudit } from '../audit.js';
import { DomainError } from '../errors.js';
import { requireAuth } from '../auth/guard.js';
import type { PackagePayload } from '../exams/package.js';
import { gradeAnswers } from './scoring.js';
import { isResultReleased, type ReleasePolicy } from '../exams/release.js';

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
  result_release: ReleasePolicy;
  results_released_at: string | null;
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

const answerSchema = z.object({
  // Validasi kepemilikan id dilakukan terhadap paket, bukan format UUID.
  questionId: z.string().min(1).max(64),
  selectedOptionId: z.string().min(1).max(64).nullable().optional(),
  isFlagged: z.boolean().default(false),
  clientRevision: z.number().int().min(1).default(1),
  clientUpdatedAt: z.string().datetime({ offset: true }).optional(),
});

const submitBody = z.object({
  sessionToken: z.string().min(20).max(200),
  reason: z.enum(['manual', 'timeout', 'forced']).default('manual'),
  answers: z.array(answerSchema).max(500),
});

const autosaveBody = z.object({
  sessionToken: z.string().min(20).max(200),
  answers: z.array(answerSchema).max(500),
});

const BASE_SELECT = `
  select ep.id as participant_id, ep.status, ep.server_deadline_at, ep.shuffle_seed,
         e.id as exam_id, e.title, e.duration_minutes, e.scheduled_start_at, e.scheduled_end_at,
         s.code as subject_code, s.name as subject_name,
         v.version, v.checksum, v.signature, v.question_count,
         e.result_release, e.results_released_at
    from exam_participants ep
    join exams e on e.id = ep.exam_id
    join subjects s on s.id = e.subject_id
    left join exam_package_versions v on v.id = ep.package_version_id
   where ep.student_id = $1`;

type AnswerInput = z.infer<typeof answerSchema>;

/** Buang jawaban duplikat per soal dan pastikan opsi memang milik soal itu. */
function validateAnswers(
  payload: PackagePayload,
  answers: AnswerInput[],
): Map<string, AnswerInput> {
  const questions = new Map(payload.questions.map((question) => [question.id, question]));
  const latest = new Map<string, AnswerInput>();
  for (const answer of answers) {
    const question = questions.get(answer.questionId);
    if (!question) {
      throw new DomainError('UNKNOWN_QUESTION', 'Soal tidak ada di paket ujian', 400);
    }
    if (
      answer.selectedOptionId &&
      !question.options.some((option) => option.id === answer.selectedOptionId)
    ) {
      throw new DomainError('INVALID_OPTION', 'Opsi bukan milik soal tersebut', 400);
    }
    latest.set(answer.questionId, answer);
  }
  return latest;
}

async function saveAnswers(
  client: PoolClient,
  schoolId: string,
  participantId: string,
  latest: Map<string, AnswerInput>,
  late: boolean,
): Promise<void> {
  if (latest.size === 0) return;
  const answers = [...latest.values()];
  await client.query(
    `insert into exam_answers
         (school_id, participant_id, question_id, selected_option_id, client_revision,
          is_flagged, client_updated_at, is_late)
       select $1, $2, x.question_id, x.selected_option_id, x.client_revision,
              x.is_flagged, x.client_updated_at, $3
         from unnest($4::uuid[], $5::uuid[], $6::int[], $7::boolean[], $8::timestamptz[])
           as x(question_id, selected_option_id, client_revision, is_flagged, client_updated_at)
       on conflict (school_id, participant_id, question_id) do update
         set selected_option_id = excluded.selected_option_id,
             client_revision = greatest(exam_answers.client_revision, excluded.client_revision),
             is_flagged = excluded.is_flagged,
             client_updated_at = excluded.client_updated_at,
             server_received_at = now(),
             is_late = exam_answers.is_late or excluded.is_late`,
    [
      schoolId,
      participantId,
      late,
      answers.map((answer) => answer.questionId),
      answers.map((answer) => answer.selectedOptionId ?? null),
      answers.map((answer) => answer.clientRevision),
      answers.map((answer) => answer.isFlagged),
      answers.map((answer) => answer.clientUpdatedAt ?? null),
    ],
  );
}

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
        resultRelease: row.result_release,
        resultsReleasedAt: row.results_released_at,
        resultReleased: isResultReleased({
          policy: row.result_release,
          releasedAt: row.results_released_at ? new Date(row.results_released_at) : null,
          scheduledEndAt: new Date(row.scheduled_end_at),
        }),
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

      // Bulk-start sudah menetapkan deadline kelas; jangan diperpanjang saat
      // siswa telat membuka aplikasi.
      const existingDeadline =
        row.status === 'started' && row.server_deadline_at
          ? new Date(row.server_deadline_at)
          : null;
      if (existingDeadline && now >= existingDeadline) {
        throw new DomainError('EXAM_CLOSED', 'Waktu ujian sudah berakhir', 409);
      }
      const byDuration = new Date(now.getTime() + row.duration_minutes * 60_000);
      const deadline = existingDeadline ?? (byDuration < end ? byDuration : end);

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

  app.get('/v1/participant/exams/:id/result', { preHandler: guard }, async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id || !UUID.test(params.id)) {
      throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);
    }
    const studentId = await studentIdOf(deps.pool, request.auth.schoolId, request.auth.userId);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{
        status: string;
        score: string | null;
        correct_count: number | null;
        total_count: number | null;
        submitted_at: string | null;
        scheduled_end_at: string;
        result_release: ReleasePolicy;
        results_released_at: string | null;
        passing_score: string | null;
      }>(
        `select ep.status, ep.score, ep.correct_count, ep.total_count, ep.submitted_at,
                e.scheduled_end_at, e.result_release, e.results_released_at, e.passing_score
           from exam_participants ep join exams e on e.id = ep.exam_id
          where ep.exam_id = $1 and ep.student_id = $2`,
        [params.id, studentId],
      );
      const row = rows[0];
      if (!row) {
        throw new DomainError('PARTICIPANT_NOT_FOUND', 'Ujian tidak ditemukan untuk akun ini', 404);
      }
      if (row.status !== 'submitted') {
        throw new DomainError('NOT_SUBMITTED', 'Ujian belum dikumpulkan', 409);
      }

      const released = isResultReleased({
        policy: row.result_release,
        releasedAt: row.results_released_at ? new Date(row.results_released_at) : null,
        scheduledEndAt: new Date(row.scheduled_end_at),
      });

      return {
        released,
        releasePolicy: row.result_release,
        scheduledEndAt: row.scheduled_end_at,
        resultsReleasedAt: row.results_released_at,
        submittedAt: row.submitted_at,
        ...(released
          ? {
              score: Number(row.score ?? 0),
              correctCount: row.correct_count ?? 0,
              totalCount: row.total_count ?? 0,
              passingScore: row.passing_score === null ? null : Number(row.passing_score),
            }
          : {}),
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

  app.post('/v1/participant/exams/:id/answers', { preHandler: guard }, async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id || !UUID.test(params.id)) {
      throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);
    }
    const parsed = autosaveBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data jawaban tidak valid', 400);
    }
    const studentId = await studentIdOf(deps.pool, request.auth.schoolId, request.auth.userId);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{
        id: string;
        status: string;
        server_deadline_at: string | null;
        session_token_hash: string | null;
        scheduled_end_at: string;
        answer_key: PackagePayload | null;
      }>(
        `select ep.id, ep.status, ep.server_deadline_at, ep.session_token_hash,
                e.scheduled_end_at, v.answer_key
           from exam_participants ep
           join exams e on e.id = ep.exam_id
           left join exam_package_versions v on v.id = ep.package_version_id
          where ep.exam_id = $1 and ep.student_id = $2`,
        [params.id, studentId],
      );
      const participant = rows[0];
      if (!participant) {
        throw new DomainError('PARTICIPANT_NOT_FOUND', 'Ujian tidak ditemukan untuk akun ini', 404);
      }
      if (participant.status === 'submitted') {
        return { accepted: 0, alreadySubmitted: true, late: false };
      }
      if (participant.status === 'void' || participant.status === 'expired') {
        throw new DomainError(
          'PARTICIPANT_INACTIVE',
          'Status peserta tidak mengizinkan simpan',
          409,
        );
      }
      if (
        !participant.session_token_hash ||
        participant.session_token_hash !== sha256(parsed.data.sessionToken)
      ) {
        throw new DomainError('INVALID_SESSION', 'Token sesi ujian tidak valid', 401);
      }
      if (!participant.answer_key) {
        throw new DomainError('PACKAGE_MISSING', 'Paket ujian tidak tersedia', 409);
      }

      const latest = validateAnswers(participant.answer_key, parsed.data.answers);
      const deadline = participant.server_deadline_at
        ? new Date(participant.server_deadline_at)
        : new Date(participant.scheduled_end_at);
      const late = new Date() > deadline;
      await saveAnswers(client, request.auth.schoolId, participant.id, latest, late);
      await client.query('update exam_participants set last_seen_at = now() where id = $1', [
        participant.id,
      ]);
      return { accepted: latest.size, alreadySubmitted: false, late };
    });

    return reply.send({ data: { ...data, serverNow: new Date().toISOString() } });
  });

  app.post('/v1/participant/exams/:id/submit', { preHandler: guard }, async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id || !UUID.test(params.id)) {
      throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);
    }
    const parsed = submitBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data jawaban tidak valid', 400);
    }
    const studentId = await studentIdOf(deps.pool, request.auth.schoolId, request.auth.userId);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{
        id: string;
        status: string;
        server_deadline_at: string | null;
        session_token_hash: string | null;
        score: string | null;
        correct_count: number | null;
        total_count: number | null;
        submitted_at: string | null;
        scheduled_end_at: string;
        result_release: ReleasePolicy;
        results_released_at: string | null;
        answer_key: PackagePayload | null;
      }>(
        `select ep.id, ep.status, ep.server_deadline_at, ep.session_token_hash,
                  ep.score, ep.correct_count, ep.total_count, ep.submitted_at,
                  e.scheduled_end_at, e.result_release, e.results_released_at, v.answer_key
             from exam_participants ep
             join exams e on e.id = ep.exam_id
             left join exam_package_versions v on v.id = ep.package_version_id
            where ep.exam_id = $1 and ep.student_id = $2
            for update of ep`,
        [params.id, studentId],
      );
      const participant = rows[0];
      if (!participant) {
        throw new DomainError('PARTICIPANT_NOT_FOUND', 'Ujian tidak ditemukan untuk akun ini', 404);
      }

      if (participant.status === 'submitted') {
        return {
          alreadySubmitted: true,
          participantId: participant.id,
          score: Number(participant.score ?? 0),
          correctCount: participant.correct_count ?? 0,
          totalCount: participant.total_count ?? 0,
          late: false,
          submittedAt: participant.submitted_at,
        };
      }
      if (participant.status === 'void' || participant.status === 'expired') {
        throw new DomainError(
          'PARTICIPANT_INACTIVE',
          'Status peserta tidak mengizinkan kirim',
          409,
        );
      }
      if (
        !participant.session_token_hash ||
        participant.session_token_hash !== sha256(parsed.data.sessionToken)
      ) {
        throw new DomainError('INVALID_SESSION', 'Token sesi ujian tidak valid', 401);
      }
      if (!participant.answer_key) {
        throw new DomainError('PACKAGE_MISSING', 'Paket ujian tidak tersedia', 409);
      }

      const payload = participant.answer_key;
      const latest = validateAnswers(payload, parsed.data.answers);

      const now = new Date();
      const deadline = participant.server_deadline_at
        ? new Date(participant.server_deadline_at)
        : new Date(participant.scheduled_end_at);
      const late = now > deadline;

      await saveAnswers(client, request.auth.schoolId, participant.id, latest, late);

      const released = isResultReleased({
        policy: participant.result_release,
        releasedAt: participant.results_released_at
          ? new Date(participant.results_released_at)
          : null,
        scheduledEndAt: new Date(participant.scheduled_end_at),
        now,
      });

      const result = late
        ? { score: 0, correctCount: 0, totalCount: payload.questions.length }
        : gradeAnswers(
            payload.questions,
            [...latest.values()].map((answer) => ({
              questionId: answer.questionId,
              selectedOptionId: answer.selectedOptionId ?? null,
            })),
          );

      await client.query(
        `update exam_participants
              set status = 'submitted',
                  submitted_at = now(),
                  submit_reason = $2,
                  score = $3,
                  correct_count = $4,
                  total_count = $5,
                  session_token_hash = null,
                  last_seen_at = now()
            where id = $1`,
        [participant.id, parsed.data.reason, result.score, result.correctCount, result.totalCount],
      );

      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: request.auth.userId,
        action: 'participant.submitted',
        entityType: 'exam_participant',
        entityId: participant.id,
        after: {
          score: result.score,
          correctCount: result.correctCount,
          totalCount: result.totalCount,
          late,
          reason: parsed.data.reason,
        },
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
      });

      return {
        alreadySubmitted: false,
        participantId: participant.id,
        released,
        ...(released
          ? {
              score: result.score,
              correctCount: result.correctCount,
              totalCount: result.totalCount,
            }
          : {}),
        late,
        submittedAt: now.toISOString(),
      };
    });

    return reply.send({ data });
  });
}
