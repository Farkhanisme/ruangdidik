import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';
import { sanitizeRichText, type Direction } from '../media/sanitize.js';
import { checksumOf, packageJson, signChecksum, type PackagePayload } from './package.js';
import { gradeAnswers } from '../participant/scoring.js';
import {
  extractDocument,
  parseDocument,
  splitMediaTokens,
  type DocumentKind,
} from './import-docx.js';
import { storeImage, type StoredImage } from '../media/store.js';
import {
  buildResultsPdf,
  buildResultsXlsx,
  summarizeResults,
  type ResultRow,
} from './results-export.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const idParams = z.object({ id: z.string().regex(UUID) });

const listQuery = z.object({
  subjectId: z.string().regex(UUID).optional(),
  status: z.enum(['draft', 'review', 'approved', 'archived']).optional(),
  q: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const optionBody = z
  .object({
    label: z.enum(['A', 'B', 'C', 'D', 'E']),
    contentText: z.string().min(1).max(2000).optional(),
    contentMediaId: z.string().regex(UUID).optional(),
    isCorrect: z.boolean().default(false),
  })
  .refine((value) => Boolean(value.contentText) || Boolean(value.contentMediaId), {
    message: 'Opsi harus berisi teks atau media',
  });

const optionsBody = z
  .array(optionBody)
  .min(2)
  .max(5)
  .superRefine((options, ctx) => {
    const correct = options.filter((option) => option.isCorrect).length;
    if (correct !== 1) {
      ctx.addIssue({ code: 'custom', message: 'Tepat satu jawaban benar diperlukan' });
    }
    if (new Set(options.map((option) => option.label)).size !== options.length) {
      ctx.addIssue({ code: 'custom', message: 'Label opsi tidak boleh duplikat' });
    }
  });

const questionBody = z.object({
  subjectId: z.string().regex(UUID),
  groupId: z.string().regex(UUID).optional(),
  code: z.string().min(1).max(50).optional(),
  stemText: z.string().min(1).max(5000),
  direction: z.enum(['ltr', 'rtl']).default('ltr'),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
  scoreWeight: z.number().positive().max(9999).default(1),
  status: z.enum(['draft', 'review', 'approved', 'archived']).default('draft'),
  options: optionsBody,
});

// PATCH sengaja tanpa default agar field yang tidak dikirim tidak menimpa nilai lama.
const questionPatch = z
  .object({
    version: z.number().int().min(1),
    subjectId: z.string().regex(UUID).optional(),
    groupId: z.string().regex(UUID).optional(),
    code: z.string().min(1).max(50).optional(),
    stemText: z.string().min(1).max(5000).optional(),
    direction: z.enum(['ltr', 'rtl']).optional(),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
    scoreWeight: z.number().positive().max(9999).optional(),
    status: z.enum(['draft', 'review', 'approved', 'archived']).optional(),
    options: optionsBody.optional(),
  })
  .refine((value) => Object.keys(value).some((key) => key !== 'version'), {
    message: 'Tidak ada perubahan',
  });

const groupBody = z.object({
  subjectId: z.string().regex(UUID),
  title: z.string().min(1).max(200).optional(),
  stimulusText: z.string().max(5000).optional(),
  direction: z.enum(['ltr', 'rtl']).default('ltr'),
});

const examCreateBody = z
  .object({
    academicYearId: z.string().regex(UUID),
    termId: z.string().regex(UUID),
    subjectId: z.string().regex(UUID),
    title: z.string().min(1).max(200),
    instructions: z.string().max(5000).optional(),
    durationMinutes: z.number().int().min(5).max(240),
    scheduledStartAt: z.string().datetime({ offset: true }),
    scheduledEndAt: z.string().datetime({ offset: true }),
    shuffleQuestions: z.boolean().default(true),
    shuffleOptions: z.boolean().default(true),
    resultRelease: z.enum(['immediate', 'after_window', 'manual']).default('after_window'),
    passingScore: z.number().min(0).max(100).optional(),
  })
  .refine((value) => new Date(value.scheduledEndAt) > new Date(value.scheduledStartAt), {
    message: 'Jadwal selesai harus setelah mulai',
  })
  .refine(
    (value) =>
      new Date(value.scheduledEndAt).getTime() - new Date(value.scheduledStartAt).getTime() >=
      value.durationMinutes * 60_000,
    { message: 'Rentang jadwal lebih pendek dari durasi ujian' },
  );

const examPatchBody = z
  .object({
    title: z.string().min(1).max(200).optional(),
    instructions: z.string().max(5000).optional(),
    durationMinutes: z.number().int().min(5).max(240).optional(),
    scheduledStartAt: z.string().datetime({ offset: true }).optional(),
    scheduledEndAt: z.string().datetime({ offset: true }).optional(),
    shuffleQuestions: z.boolean().optional(),
    shuffleOptions: z.boolean().optional(),
    resultRelease: z.enum(['immediate', 'after_window', 'manual']).optional(),
    passingScore: z.number().min(0).max(100).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Tidak ada perubahan' });

const examListQuery = listQuery.extend({
  status: z.enum(['draft', 'published', 'closed', 'archived']).optional(),
});

const extendBody = z.object({
  extraMinutes: z.number().int().min(1).max(120),
  reason: z.string().min(1).max(200),
});

const participantParams = idParams.extend({ pid: z.string().regex(UUID) });

const bulkStartBody = z.object({ classId: z.string().regex(UUID).optional() });

const rescheduleBody = z.object({
  scheduledStartAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(5).max(240).default(90),
  examIds: z.array(z.string().regex(UUID)).max(200).optional(),
});

const resultsQuery = z.object({
  format: z.enum(['json', 'xlsx', 'pdf']).default('json'),
});

const idListBody = z.object({
  ids: z.array(z.string().regex(UUID)).min(1).max(200),
});

const importQuery = z.object({
  subjectId: z.string().regex(UUID),
  groupId: z.string().regex(UUID).optional(),
});

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const DOC_MIME = 'application/msword';
const RTF_MIMES = ['application/rtf', 'text/rtf'];
const PDF_MIME = 'application/pdf';
const MAX_DOC_BYTES = 10 * 1024 * 1024;
const MAX_IMPORT_QUESTIONS = 200;

export interface ExamDeps {
  pool: Pool;
  secret: string;
  can: Can;
  /** Direktori media; default env MEDIA_ROOT (dipakai juga oleh unggahan manual). */
  mediaRoot?: string;
}

interface ExamRow {
  id: string;
  subject_id: string;
  academic_year_id: string;
  term_id: string;
  title: string;
  status: string;
  duration_minutes: number;
  scheduled_start_at: string;
  scheduled_end_at: string;
  shuffle_questions: boolean;
  shuffle_options: boolean;
}

interface QuestionRow {
  id: string;
  subject_id: string;
  group_id: string | null;
  code: string | null;
  stem_text: string;
  direction: Direction;
  option_count: number;
  score_weight: string;
  difficulty: string | null;
  status: string;
  version: number;
  created_at: string;
  updated_at: string;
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

async function ensureSubject(client: PoolClient, subjectId: string): Promise<void> {
  const { rows } = await client.query('select 1 from subjects where id = $1', [subjectId]);
  if (!rows[0]) throw new DomainError('SUBJECT_NOT_FOUND', 'Mata pelajaran tidak ada', 404);
}

async function ensureGroup(client: PoolClient, groupId: string | undefined): Promise<void> {
  if (!groupId) return;
  const { rows } = await client.query('select 1 from question_groups where id = $1', [groupId]);
  if (!rows[0]) throw new DomainError('GROUP_NOT_FOUND', 'Grup soal tidak ada', 404);
}

/** Semua media yang dirujuk harus milik sekolah ini (RLS memastikan kepemilikan). */
async function ensureMedia(client: PoolClient, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const { rows } = await client.query<{ id: string }>(
    'select id from media_files where id = any($1::uuid[])',
    [unique],
  );
  if (rows.length !== unique.length) {
    throw new DomainError('MEDIA_NOT_FOUND', 'Media tidak ditemukan', 400);
  }
}

async function findQuestion(client: PoolClient, id: string): Promise<QuestionRow> {
  const { rows } = await client.query<QuestionRow>(
    `select id, subject_id, group_id, code, stem_text, direction, option_count,
            score_weight, difficulty, status, version, created_at, updated_at
       from questions where id = $1`,
    [id],
  );
  if (!rows[0]) throw new DomainError('QUESTION_NOT_FOUND', 'Soal tidak ada', 404);
  return rows[0];
}

async function loadOptions(client: PoolClient, questionId: string) {
  const { rows } = await client.query(
    `select id, label, content_text, content_media_id, is_correct, sort_order
       from question_options where question_id = $1 order by sort_order, label`,
    [questionId],
  );
  return rows;
}

async function insertOptions(
  client: PoolClient,
  schoolId: string,
  questionId: string,
  options: z.infer<typeof optionsBody>,
  direction: Direction,
) {
  for (const [index, option] of options.entries()) {
    await client.query(
      `insert into question_options
         (school_id, question_id, label, content_text, content_media_id, is_correct, sort_order)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        schoolId,
        questionId,
        option.label,
        option.contentText ? sanitizeRichText(option.contentText, direction) : null,
        option.contentMediaId ?? null,
        option.isCorrect,
        index + 1,
      ],
    );
  }
}

function mediaIdsOf(body: {
  options?: { contentMediaId?: string | undefined }[] | undefined;
}): string[] {
  return (body.options ?? [])
    .map((option) => option.contentMediaId)
    .filter((value): value is string => Boolean(value));
}

async function findExam(client: PoolClient, id: string): Promise<ExamRow> {
  const { rows } = await client.query<ExamRow>(
    `select id, subject_id, academic_year_id, term_id, title, status, duration_minutes,
            scheduled_start_at, scheduled_end_at, shuffle_questions, shuffle_options
       from exams where id = $1`,
    [id],
  );
  if (!rows[0]) throw new DomainError('EXAM_NOT_FOUND', 'Ujian tidak ada', 404);
  return rows[0];
}

function ensureDraft(exam: ExamRow): void {
  if (exam.status !== 'draft') {
    throw new DomainError('EXAM_NOT_DRAFT', 'Ujian hanya bisa diubah saat masih draft', 409);
  }
}

async function ensureTermYear(
  client: PoolClient,
  termId: string,
  academicYearId: string,
): Promise<void> {
  const { rows } = await client.query(
    'select 1 from terms where id = $1 and academic_year_id = $2',
    [termId, academicYearId],
  );
  if (!rows[0]) {
    throw new DomainError('TERM_YEAR_MISMATCH', 'Semester bukan milik tahun ajaran itu', 400);
  }
}

async function examDetail(client: PoolClient, id: string) {
  const exam = await findExam(client, id);
  const { rows: meta } = await client.query(
    `select e.instructions, e.shuffle_questions, e.shuffle_options, e.result_release,
            e.passing_score, e.published_at, e.results_released_at, e.created_at, e.updated_at,
            s.code as subject_code, s.name as subject_name,
            y.name as academic_year_name, t.name as term_name
       from exams e
       join subjects s on s.id = e.subject_id
       join academic_years y on y.id = e.academic_year_id
       join terms t on t.id = e.term_id
      where e.id = $1`,
    [id],
  );
  const { rows: classes } = await client.query(
    `select c.id, c.name, c.grade_level
       from exam_classes ec join classes c on c.id = ec.class_id
      where ec.exam_id = $1 order by c.grade_level, c.name`,
    [id],
  );
  const { rows: questions } = await client.query(
    `select eq.position, q.id, q.code, q.stem_text, q.direction, q.option_count, q.status,
            q.group_id, q.stem_media_id, g.stimulus_text, g.direction as stimulus_direction
       from exam_questions eq
       join questions q on q.id = eq.question_id
       left join question_groups g on g.id = q.group_id
      where eq.exam_id = $1 order by eq.position`,
    [id],
  );
  return { ...exam, ...meta[0], classes, questions };
}

export function registerExamRoutes(app: FastifyInstance, deps: ExamDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  for (const mime of [DOCX_MIME, DOC_MIME, PDF_MIME, ...RTF_MIMES]) {
    app.addContentTypeParser(
      mime,
      { parseAs: 'buffer', bodyLimit: MAX_DOC_BYTES + 1 },
      (_request, body, done) => done(null, body),
    );
  }

  app.get('/v1/question-groups', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'exam.read');
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter daftar grup tidak valid', 400);
    }
    const { subjectId, limit, offset } = parsed.data;

    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select g.id, g.subject_id, g.title, g.stimulus_text, g.direction, g.created_at,
                s.code as subject_code, s.name as subject_name
           from question_groups g join subjects s on s.id = g.subject_id
          where ($1::uuid is null or g.subject_id = $1)
          order by g.created_at desc
          limit $2 offset $3`,
        [subjectId ?? null, limit, offset],
      );
      return rows;
    });
    return reply.send({ data: rows, meta: { limit, offset, count: rows.length } });
  });

  app.post('/v1/question-groups', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.manage');
    const parsed = groupBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data grup soal tidak valid', 400);
    }
    const { subjectId, title, stimulusText, direction } = parsed.data;

    const row = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      await ensureSubject(client, subjectId);
      const { rows } = await client.query(
        `insert into question_groups (school_id, subject_id, title, stimulus_text, direction, created_by)
         values ($1, $2, $3, $4, $5, $6)
         returning id, subject_id, title, stimulus_text, direction, created_at`,
        [
          request.auth.schoolId,
          subjectId,
          title ?? null,
          stimulusText ? sanitizeRichText(stimulusText, direction) : null,
          direction,
          actor.userId,
        ],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'question_group.created',
        entityType: 'question_group',
        entityId: rows[0]!.id,
        after: { subjectId, title: title ?? null },
        ...meta(request),
      });
      return rows[0]!;
    });
    return reply.status(201).send({ data: row });
  });

  app.get('/v1/questions', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'exam.read');
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter daftar soal tidak valid', 400);
    }
    const { subjectId, status, q, limit, offset } = parsed.data;

    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select q.id, q.subject_id, q.group_id, q.code, q.stem_text, q.direction,
                q.option_count, q.score_weight, q.difficulty, q.status, q.version, q.updated_at,
                s.code as subject_code, s.name as subject_name
           from questions q join subjects s on s.id = q.subject_id
          where ($1::uuid is null or q.subject_id = $1)
            and ($2::text is null or q.status::text = $2)
            and ($3::text is null or q.stem_text ilike '%' || $3 || '%' or q.code ilike '%' || $3 || '%')
          order by q.updated_at desc
          limit $4 offset $5`,
        [subjectId ?? null, status ?? null, q ?? null, limit, offset],
      );
      return rows;
    });
    return reply.send({ data: rows, meta: { limit, offset, count: rows.length } });
  });

  app.get('/v1/questions/:id', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'exam.read');
    const params = idParams.safeParse(request.params);
    if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id soal tidak valid', 400);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const question = await findQuestion(client, params.data.id);
      return { ...question, options: await loadOptions(client, question.id) };
    });
    return reply.send({ data });
  });

  app.post('/v1/questions', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.manage');
    const parsed = questionBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Data soal tidak valid',
        400,
      );
    }
    const body = parsed.data;

    const row = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      await ensureSubject(client, body.subjectId);
      await ensureGroup(client, body.groupId);
      await ensureMedia(client, mediaIdsOf(body));

      const { rows } = await client.query<{ id: string }>(
        `insert into questions (school_id, subject_id, group_id, code, stem_text, direction,
                                option_count, score_weight, difficulty, status, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         returning id`,
        [
          request.auth.schoolId,
          body.subjectId,
          body.groupId ?? null,
          body.code ?? null,
          sanitizeRichText(body.stemText, body.direction),
          body.direction,
          body.options.length,
          body.scoreWeight,
          body.difficulty ?? null,
          body.status,
          actor.userId,
        ],
      );
      const id = rows[0]!.id;
      await insertOptions(client, request.auth.schoolId, id, body.options, body.direction);
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'question.created',
        entityType: 'question',
        entityId: id,
        after: { subjectId: body.subjectId, optionCount: body.options.length },
        ...meta(request),
      });
      const question = await findQuestion(client, id);
      return { ...question, options: await loadOptions(client, id) };
    });

    return reply.status(201).send({ data: row });
  });

  app.patch('/v1/questions/:id', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.manage');
    const params = idParams.safeParse(request.params);
    const parsed = questionPatch.safeParse(request.body);
    if (!params.success || !parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        parsed.success
          ? 'Id soal tidak valid'
          : (parsed.error.issues[0]?.message ?? 'Data soal tidak valid'),
        400,
      );
    }
    const patch = parsed.data;

    const row = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const current = await findQuestion(client, params.data.id);
      if (current.version !== patch.version) {
        throw new DomainError(
          'VERSION_CONFLICT',
          'Soal sudah diubah pengguna lain; muat ulang',
          409,
        );
      }
      if (patch.subjectId) await ensureSubject(client, patch.subjectId);
      if (patch.groupId) await ensureGroup(client, patch.groupId);
      await ensureMedia(client, mediaIdsOf(patch));

      const direction = (patch.direction ?? current.direction) as Direction;
      const stem =
        patch.stemText !== undefined
          ? sanitizeRichText(patch.stemText, direction)
          : current.stem_text;
      const optionCount = patch.options?.length ?? current.option_count;

      const { rowCount } = await client.query(
        `update questions
            set subject_id = coalesce($2, subject_id),
                group_id = coalesce($3, group_id),
                code = coalesce($4, code),
                stem_text = $5,
                direction = $6,
                option_count = $7,
                score_weight = coalesce($8, score_weight),
                difficulty = coalesce($9, difficulty),
                status = coalesce($10, status),
                version = version + 1
          where id = $1 and version = $11`,
        [
          current.id,
          patch.subjectId ?? null,
          patch.groupId ?? null,
          patch.code ?? null,
          stem,
          direction,
          optionCount,
          patch.scoreWeight ?? null,
          patch.difficulty ?? null,
          patch.status ?? null,
          patch.version,
        ],
      );
      if (!rowCount) {
        throw new DomainError(
          'VERSION_CONFLICT',
          'Soal sudah diubah pengguna lain; muat ulang',
          409,
        );
      }

      if (patch.options) {
        await client.query('delete from question_options where question_id = $1', [current.id]);
        await insertOptions(client, request.auth.schoolId, current.id, patch.options, direction);
      }

      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'question.updated',
        entityType: 'question',
        entityId: current.id,
        before: { version: current.version, status: current.status },
        after: { version: current.version + 1, status: patch.status ?? current.status },
        ...meta(request),
      });

      const question = await findQuestion(client, current.id);
      return { ...question, options: await loadOptions(client, current.id) };
    });

    return reply.send({ data: row });
  });

  app.get('/v1/exams', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'exam.read');
    const parsed = examListQuery.safeParse(request.query);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter daftar ujian tidak valid', 400);
    }
    const { subjectId, status, q, limit, offset } = parsed.data;

    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query(
        `select e.id, e.title, e.status, e.duration_minutes, e.scheduled_start_at,
                e.scheduled_end_at, e.result_release,
                s.code as subject_code, s.name as subject_name,
                y.name as academic_year_name, t.name as term_name,
                (select count(*)::int from exam_questions eq where eq.exam_id = e.id) as question_count,
                (select count(*)::int from exam_questions eq
                   join questions q on q.id = eq.question_id
                  where eq.exam_id = e.id
                    and not exists (select 1 from question_options o
                                     where o.question_id = q.id and o.is_correct)) as unkeyed_count,
                (select count(*)::int from exam_classes ec where ec.exam_id = e.id) as class_count
           from exams e
           join subjects s on s.id = e.subject_id
           join academic_years y on y.id = e.academic_year_id
           join terms t on t.id = e.term_id
          where ($1::uuid is null or e.subject_id = $1)
            and ($2::text is null or e.status::text = $2)
            and ($3::text is null or e.title ilike '%' || $3 || '%')
          order by e.scheduled_start_at desc
          limit $4 offset $5`,
        [subjectId ?? null, status ?? null, q ?? null, limit, offset],
      );
      return rows;
    });
    return reply.send({ data: rows, meta: { limit, offset, count: rows.length } });
  });

  app.get('/v1/exams/:id', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'exam.read');
    const params = idParams.safeParse(request.params);
    if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);

    const data = await withTenant(deps.pool, request.auth.schoolId, (client) =>
      examDetail(client, params.data.id),
    );
    return reply.send({ data });
  });

  app.post('/v1/exams', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.manage');
    const parsed = examCreateBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Data ujian tidak valid',
        400,
      );
    }
    const body = parsed.data;

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      await ensureSubject(client, body.subjectId);
      await ensureTermYear(client, body.termId, body.academicYearId);
      const { rows } = await client.query<{ id: string }>(
        `insert into exams (school_id, academic_year_id, term_id, subject_id, title, instructions,
                            duration_minutes, scheduled_start_at, scheduled_end_at,
                            shuffle_questions, shuffle_options, result_release, passing_score, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         returning id`,
        [
          request.auth.schoolId,
          body.academicYearId,
          body.termId,
          body.subjectId,
          body.title,
          body.instructions ?? null,
          body.durationMinutes,
          body.scheduledStartAt,
          body.scheduledEndAt,
          body.shuffleQuestions,
          body.shuffleOptions,
          body.resultRelease,
          body.passingScore ?? null,
          actor.userId,
        ],
      );
      const id = rows[0]!.id;
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'exam.created',
        entityType: 'exam',
        entityId: id,
        after: { title: body.title, subjectId: body.subjectId },
        ...meta(request),
      });
      return examDetail(client, id);
    });

    return reply.status(201).send({ data });
  });

  app.post('/v1/exams/reschedule', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.manage');
    const parsed = rescheduleBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Jadwal massal tidak valid', 400);
    }
    const start = new Date(parsed.data.scheduledStartAt);
    const end = new Date(start.getTime() + parsed.data.durationMinutes * 60_000);

    const updated = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `update exams
            set scheduled_start_at = $1, scheduled_end_at = $2, duration_minutes = $3
          where status = 'draft'
            and ($4::uuid[] is null or id = any($4::uuid[]))
          returning id`,
        [
          start.toISOString(),
          end.toISOString(),
          parsed.data.durationMinutes,
          parsed.data.examIds ?? null,
        ],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'exam.rescheduled',
        entityType: 'exam',
        after: {
          count: rows.length,
          scheduledStartAt: start.toISOString(),
          durationMinutes: parsed.data.durationMinutes,
          examIds: parsed.data.examIds ?? null,
        },
        ...meta(request),
      });
      return rows.length;
    });

    return reply.send({
      data: {
        updated,
        scheduledStartAt: start.toISOString(),
        scheduledEndAt: end.toISOString(),
      },
    });
  });

  app.patch('/v1/exams/:id', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.manage');
    const params = idParams.safeParse(request.params);
    const parsed = examPatchBody.safeParse(request.body);
    if (!params.success || !parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data ujian tidak valid', 400);
    }
    const patch = parsed.data;

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const exam = await findExam(client, params.data.id);
      ensureDraft(exam);

      const start = patch.scheduledStartAt ?? exam.scheduled_start_at;
      const end = patch.scheduledEndAt ?? exam.scheduled_end_at;
      const duration = patch.durationMinutes ?? exam.duration_minutes;
      if (new Date(end) <= new Date(start)) {
        throw new DomainError('INVALID_RANGE', 'Jadwal selesai harus setelah mulai', 400);
      }
      if (new Date(end).getTime() - new Date(start).getTime() < duration * 60_000) {
        throw new DomainError('WINDOW_TOO_SHORT', 'Rentang jadwal lebih pendek dari durasi', 400);
      }

      await client.query(
        `update exams
            set title = coalesce($2, title),
                instructions = coalesce($3, instructions),
                duration_minutes = $4,
                scheduled_start_at = $5,
                scheduled_end_at = $6,
                shuffle_questions = coalesce($7, shuffle_questions),
                shuffle_options = coalesce($8, shuffle_options),
                result_release = coalesce($9, result_release),
                passing_score = coalesce($10, passing_score)
          where id = $1`,
        [
          exam.id,
          patch.title ?? null,
          patch.instructions ?? null,
          duration,
          start,
          end,
          patch.shuffleQuestions ?? null,
          patch.shuffleOptions ?? null,
          patch.resultRelease ?? null,
          patch.passingScore ?? null,
        ],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'exam.updated',
        entityType: 'exam',
        entityId: exam.id,
        after: { title: patch.title ?? exam.title },
        ...meta(request),
      });
      return examDetail(client, exam.id);
    });

    return reply.send({ data });
  });

  app.put('/v1/exams/:id/questions', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.manage');
    const params = idParams.safeParse(request.params);
    const parsed = idListBody.safeParse(request.body);
    if (!params.success || !parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Daftar soal tidak valid', 400);
    }
    const ids = parsed.data.ids;
    if (new Set(ids).size !== ids.length) {
      throw new DomainError('DUPLICATE_QUESTION', 'Soal yang sama dipilih dua kali', 400);
    }

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const exam = await findExam(client, params.data.id);
      ensureDraft(exam);

      const { rows } = await client.query<{ id: string; subject_id: string; status: string }>(
        'select id, subject_id, status from questions where id = any($1::uuid[])',
        [ids],
      );
      if (rows.length !== ids.length) {
        throw new DomainError('QUESTION_NOT_FOUND', 'Ada soal yang tidak ditemukan', 404);
      }
      if (rows.some((row) => row.subject_id !== exam.subject_id)) {
        throw new DomainError('SUBJECT_MISMATCH', 'Soal harus dari mapel ujian', 400);
      }
      if (rows.some((row) => row.status === 'archived')) {
        throw new DomainError('QUESTION_ARCHIVED', 'Soal arsip tidak bisa dipakai', 400);
      }

      await client.query('delete from exam_questions where exam_id = $1', [exam.id]);
      for (const [index, questionId] of ids.entries()) {
        await client.query(
          `insert into exam_questions (school_id, exam_id, question_id, position)
           values ($1, $2, $3, $4)`,
          [request.auth.schoolId, exam.id, questionId, index + 1],
        );
      }
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'exam.questions_set',
        entityType: 'exam',
        entityId: exam.id,
        after: { count: ids.length },
        ...meta(request),
      });
      return examDetail(client, exam.id);
    });

    return reply.send({ data });
  });

  app.put('/v1/exams/:id/classes', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.manage');
    const params = idParams.safeParse(request.params);
    const parsed = idListBody.safeParse(request.body);
    if (!params.success || !parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Daftar kelas tidak valid', 400);
    }
    const ids = [...new Set(parsed.data.ids)];

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const exam = await findExam(client, params.data.id);
      ensureDraft(exam);

      const { rows } = await client.query<{ id: string; academic_year_id: string }>(
        'select id, academic_year_id from classes where id = any($1::uuid[])',
        [ids],
      );
      if (rows.length !== ids.length) {
        throw new DomainError('CLASS_NOT_FOUND', 'Ada kelas yang tidak ditemukan', 404);
      }
      if (rows.some((row) => row.academic_year_id !== exam.academic_year_id)) {
        throw new DomainError('CLASS_YEAR_MISMATCH', 'Kelas bukan dari tahun ajaran ujian', 400);
      }

      await client.query('delete from exam_classes where exam_id = $1', [exam.id]);
      for (const classId of ids) {
        await client.query(
          'insert into exam_classes (school_id, exam_id, class_id) values ($1, $2, $3)',
          [request.auth.schoolId, exam.id, classId],
        );
      }
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'exam.classes_set',
        entityType: 'exam',
        entityId: exam.id,
        after: { count: ids.length },
        ...meta(request),
      });
      return examDetail(client, exam.id);
    });

    return reply.send({ data });
  });

  app.post('/v1/exams/:id/publish', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.publish');
    const params = idParams.safeParse(request.params);
    if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const exam = await findExam(client, params.data.id);

      if (exam.status === 'published') {
        const { rows } = await client.query<{
          id: string;
          version: number;
          checksum: string;
          signature: string | null;
          question_count: number;
          created_at: string;
        }>(
          `select id, version, checksum, signature, question_count, created_at
             from exam_package_versions where exam_id = $1 order by version desc limit 1`,
          [exam.id],
        );
        if (!rows[0]) throw new DomainError('PACKAGE_MISSING', 'Paket ujian tidak ditemukan', 409);
        const { rows: counts } = await client.query<{ total: number }>(
          'select count(*)::int as total from exam_participants where exam_id = $1',
          [exam.id],
        );
        return {
          idempotent: true,
          examId: exam.id,
          versionId: rows[0].id,
          version: rows[0].version,
          checksum: rows[0].checksum,
          signature: rows[0].signature,
          questionCount: rows[0].question_count,
          publishedAt: rows[0].created_at,
          participants: { created: 0, total: counts[0]?.total ?? 0 },
        };
      }
      if (exam.status !== 'draft') {
        throw new DomainError('EXAM_NOT_DRAFT', 'Hanya ujian draft yang bisa diterbitkan', 409);
      }

      const detail = (await examDetail(client, exam.id)) as {
        questions: {
          id: string;
          position: number;
          code: string | null;
          stem_text: string;
          direction: string;
          status: string;
          group_id: string | null;
          stem_media_id: string | null;
          stimulus_text: string | null;
          stimulus_direction: string | null;
        }[];
        classes: { id: string; name: string; grade_level: number }[];
      };
      if (detail.questions.length === 0) {
        throw new DomainError('NO_QUESTIONS', 'Pilih soal sebelum menerbitkan', 400);
      }
      if (detail.classes.length === 0) {
        throw new DomainError('NO_CLASSES', 'Pilih kelas sebelum menerbitkan', 400);
      }
      if (detail.questions.some((question) => question.status === 'archived')) {
        throw new DomainError('QUESTION_ARCHIVED', 'Ada soal arsip di ujian ini', 400);
      }

      // Nilai hanya bisa dihitung bila setiap soal punya tepat satu kunci.
      const { rows: keyCheck } = await client.query<{
        id: string;
        options: number;
        correct: number;
      }>(
        `select q.id,
                count(o.id)::int as options,
                count(*) filter (where o.is_correct)::int as correct
           from exam_questions eq
           join questions q on q.id = eq.question_id
           left join question_options o on o.question_id = q.id
          where eq.exam_id = $1
          group by q.id`,
        [exam.id],
      );
      const invalid = keyCheck.find(
        (row) => row.options < 2 || row.options > 5 || row.correct !== 1,
      );
      if (invalid) {
        throw new DomainError(
          'QUESTION_WITHOUT_KEY',
          'Semua soal harus punya 2–5 opsi dengan tepat satu kunci jawaban',
          400,
        );
      }

      const questionIds = detail.questions.map((question) => question.id);

      const { rows: optionRows } = await client.query<{
        question_id: string;
        id: string;
        label: string;
        content_text: string | null;
        content_media_id: string | null;
        is_correct: boolean;
        sort_order: number;
      }>(
        `select question_id, id, label, content_text, content_media_id, is_correct, sort_order
           from question_options where question_id = any($1::uuid[])
          order by question_id, sort_order, label`,
        [questionIds],
      );

      const mediaIds = [
        ...new Set(
          [
            ...optionRows.map((option) => option.content_media_id),
            ...detail.questions.map((question) => question.stem_media_id),
          ].filter((value): value is string => Boolean(value)),
        ),
      ];
      const { rows: mediaRows } = mediaIds.length
        ? await client.query<{ id: string; storage_key: string }>(
            'select id, storage_key from media_files where id = any($1::uuid[])',
            [mediaIds],
          )
        : { rows: [] as { id: string; storage_key: string }[] };
      const mediaUrl = new Map(mediaRows.map((row) => [row.id, `/media/${row.storage_key}`]));

      const payload: PackagePayload = {
        exam: {
          id: exam.id,
          title: exam.title,
          subjectId: exam.subject_id,
          academicYearId: exam.academic_year_id,
          termId: exam.term_id,
          durationMinutes: exam.duration_minutes,
          scheduledStartAt: exam.scheduled_start_at,
          scheduledEndAt: exam.scheduled_end_at,
          shuffleQuestions: exam.shuffle_questions,
          shuffleOptions: exam.shuffle_options,
          generatedAt: new Date().toISOString(),
        },
        classes: detail.classes.map((row) => ({
          id: row.id,
          name: row.name,
          gradeLevel: row.grade_level,
        })),
        questions: detail.questions.map((question) => ({
          id: question.id,
          position: question.position,
          code: question.code,
          stemText: question.stem_text,
          direction: question.direction,
          groupId: question.group_id,
          stimulus: question.stimulus_text
            ? { text: question.stimulus_text, direction: question.stimulus_direction ?? 'ltr' }
            : null,
          stemMediaUrl: question.stem_media_id
            ? (mediaUrl.get(question.stem_media_id) ?? null)
            : null,
          scoreWeight: 1,
          options: optionRows
            .filter((option) => option.question_id === question.id)
            .map((option) => ({
              id: option.id,
              label: option.label,
              contentText: option.content_text,
              contentMediaId: option.content_media_id,
              contentMediaUrl: option.content_media_id
                ? (mediaUrl.get(option.content_media_id) ?? null)
                : null,
              isCorrect: option.is_correct,
            })),
        })),
      };

      const checksum = checksumOf(packageJson(payload));
      const signature = signChecksum(deps.secret, checksum);

      const { rows: versionRows } = await client.query<{ version: number }>(
        'select coalesce(max(version), 0) + 1 as version from exam_package_versions where exam_id = $1',
        [exam.id],
      );
      const version = versionRows[0]!.version;

      const { rows: packageRows } = await client.query<{ id: string; created_at: string }>(
        `insert into exam_package_versions
           (school_id, exam_id, version, checksum, signature, storage_key, answer_key, question_count, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         returning id, created_at`,
        [
          request.auth.schoolId,
          exam.id,
          version,
          checksum,
          signature,
          // Paket disimpan di DB; storage_key hanya penanda (tidak disajikan publik).
          `db://exam/${exam.id}/v${version}`,
          JSON.stringify(payload),
          payload.questions.length,
          actor.userId,
        ],
      );

      const { rows: students } = await client.query<{ id: string }>(
        `select distinct s.id
           from students s
           join student_enrollments e on e.student_id = s.id
          where e.status = 'active'
            and e.academic_year_id = $1
            and e.class_id = any($2::uuid[])`,
        [exam.academic_year_id, payload.classes.map((row) => row.id)],
      );
      if (students.length === 0) {
        throw new DomainError('NO_PARTICIPANTS', 'Belum ada siswa aktif di kelas terpilih', 400);
      }

      let created = 0;
      for (const student of students) {
        const { rowCount } = await client.query(
          `insert into exam_participants
             (school_id, exam_id, package_version_id, student_id, status, shuffle_seed)
           values ($1, $2, $3, $4, 'invited', $5)
           on conflict (school_id, exam_id, student_id) do nothing`,
          [
            request.auth.schoolId,
            exam.id,
            packageRows[0]!.id,
            student.id,
            randomBytes(16).toString('hex'),
          ],
        );
        created += rowCount ?? 0;
      }

      await client.query(
        "update exams set status = 'published', published_at = now() where id = $1",
        [exam.id],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'exam.published',
        entityType: 'exam',
        entityId: exam.id,
        after: { version, checksum, participants: students.length },
        ...meta(request),
      });

      return {
        idempotent: false,
        examId: exam.id,
        versionId: packageRows[0]!.id,
        version,
        checksum,
        signature,
        questionCount: payload.questions.length,
        publishedAt: packageRows[0]!.created_at,
        participants: { created, total: students.length },
      };
    });

    return reply.status(result.idempotent ? 200 : 201).send({ data: result });
  });

  app.post(
    '/v1/questions/import',
    { preHandler: guard, bodyLimit: MAX_DOC_BYTES + 1 },
    async (request, reply) => {
      const actor = await authorize(deps.can, request, 'exam.manage');
      const parsedQuery = importQuery.safeParse(request.query);
      if (!parsedQuery.success) {
        throw new DomainError('VALIDATION_ERROR', 'subjectId wajib diisi', 400);
      }
      const { subjectId, groupId } = parsedQuery.data;

      const mime = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      const kind: DocumentKind | null =
        mime === DOCX_MIME
          ? 'docx'
          : mime === DOC_MIME
            ? 'doc'
            : mime === PDF_MIME
              ? 'pdf'
              : RTF_MIMES.includes(mime)
                ? 'rtf'
                : null;
      if (!kind) {
        throw new DomainError(
          'UNSUPPORTED_MEDIA_TYPE',
          'Hanya dokumen .docx, .doc, .rtf, atau .pdf yang didukung',
          415,
        );
      }

      const body = request.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        throw new DomainError('EMPTY_FILE', 'Berkas kosong', 400);
      }
      if (body.length > MAX_DOC_BYTES) {
        throw new DomainError('FILE_TOO_LARGE', 'Maksimal 10 MB', 413);
      }

      let questions;
      let warnings;
      let content;
      try {
        content = await extractDocument(body, kind);
        ({ questions, warnings } = parseDocument(content));
      } catch {
        throw new DomainError('PARSE_ERROR', 'Dokumen tidak bisa dibaca', 400);
      }

      // Gambar docx disimpan ke media tenant lalu token `{{media-N}}` diganti URL.
      const mediaRoot = deps.mediaRoot ?? process.env.MEDIA_ROOT ?? '/data/media';
      const imageMap = new Map<string, StoredImage>();
      for (const image of content.images ?? []) {
        const stored = await storeImage(
          deps.pool,
          request.auth.schoolId,
          actor.userId,
          mediaRoot,
          image.buffer,
          image.mime,
        );
        if (stored) imageMap.set(image.key, stored);
        else
          warnings.push(
            `Gambar ${image.key} (${image.mime}) dilewati: maksimal 2 MB, format PNG/JPEG/WebP`,
          );
      }
      if (questions.length === 0) {
        throw new DomainError('NO_QUESTIONS', 'Tidak ada soal yang terdeteksi', 400);
      }
      if (questions.length > MAX_IMPORT_QUESTIONS) {
        throw new DomainError(
          'TOO_MANY_QUESTIONS',
          `Maksimal ${MAX_IMPORT_QUESTIONS} soal per impor`,
          400,
        );
      }

      const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
        await ensureSubject(client, subjectId);
        await ensureGroup(client, groupId);

        const stimulusGroups = new Map<string, string>();
        const ensureStimulusGroup = async (stimulus: {
          text: string;
          direction: 'ltr' | 'rtl';
        }): Promise<string> => {
          const existing = stimulusGroups.get(stimulus.text);
          if (existing) return existing;
          const title =
            stimulus.text
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 80) || 'Stimulus';
          const { rows } = await client.query<{ id: string }>(
            `insert into question_groups
               (school_id, subject_id, title, stimulus_text, direction, created_by)
             values ($1, $2, $3, $4, $5, $6) returning id`,
            [
              request.auth.schoolId,
              subjectId,
              title,
              sanitizeRichText(stimulus.text, stimulus.direction),
              stimulus.direction,
              actor.userId,
            ],
          );
          stimulusGroups.set(stimulus.text, rows[0]!.id);
          return rows[0]!.id;
        };

        const ids: string[] = [];
        let needsKey = 0;
        for (const question of questions) {
          const stimulusGroupId = question.stimulus
            ? await ensureStimulusGroup(question.stimulus)
            : null;
          const questionGroupId = groupId ?? stimulusGroupId;
          const stem = splitMediaTokens(question.stem);
          const stemMedia = stem.keys.map((key) => imageMap.get(key)).find(Boolean) ?? null;
          if (stem.keys.length > 1) {
            warnings.push(
              `Soal "${question.stem.slice(0, 40)}": ${stem.keys.length} gambar, hanya yang pertama dipakai`,
            );
          }
          const { rows } = await client.query<{ id: string }>(
            `insert into questions (school_id, subject_id, group_id, stem_text, direction,
                                    option_count, status, created_by, stem_media_id)
             values ($1, $2, $3, $4, $5, $6, 'draft', $7, $8)
             returning id`,
            [
              request.auth.schoolId,
              subjectId,
              questionGroupId,
              sanitizeRichText(stem.text || '<p></p>', question.direction),
              question.direction,
              question.options.length,
              actor.userId,
              stemMedia?.id ?? null,
            ],
          );
          const id = rows[0]!.id;
          ids.push(id);
          if (!question.options.some((option) => option.isCorrect)) needsKey += 1;
          for (const [index, option] of question.options.entries()) {
            const content = splitMediaTokens(option.text);
            const optionMedia = content.keys.map((key) => imageMap.get(key)).find(Boolean) ?? null;
            if (content.keys.length > 1) {
              warnings.push(
                `Opsi ${option.label} soal "${question.stem.slice(0, 40)}": ${content.keys.length} gambar, hanya yang pertama dipakai`,
              );
            }
            await client.query(
              `insert into question_options
                 (school_id, question_id, label, content_text, content_media_id, is_correct, sort_order)
               values ($1, $2, $3, $4, $5, $6, $7)`,
              [
                request.auth.schoolId,
                id,
                option.label,
                sanitizeRichText(content.text || '<p></p>', question.direction),
                optionMedia?.id ?? null,
                option.isCorrect,
                index + 1,
              ],
            );
          }
        }

        await writeAudit(client, {
          schoolId: request.auth.schoolId,
          actorUserId: actor.userId,
          action: 'question.imported',
          entityType: 'question',
          after: { count: ids.length, kind },
          ...meta(request),
        });

        return { ids, needsKey };
      });

      return reply.status(201).send({
        data: {
          imported: result.ids.length,
          needsKey: result.needsKey,
          ids: result.ids,
          warnings,
        },
      });
    },
  );

  app.post('/v1/exams/:id/release-results', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.publish');
    const params = idParams.safeParse(request.params);
    if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const exam = await findExam(client, params.data.id);
      if (exam.status !== 'published' && exam.status !== 'closed') {
        throw new DomainError(
          'EXAM_NOT_PUBLISHED',
          'Hasil hanya bisa dirilis untuk ujian terbit',
          409,
        );
      }

      const { rows } = await client.query<{ results_released_at: string | null }>(
        'select results_released_at from exams where id = $1',
        [exam.id],
      );
      if (rows[0]?.results_released_at) {
        return { releasedAt: rows[0].results_released_at, idempotent: true };
      }

      const { rows: updated } = await client.query<{ results_released_at: string }>(
        `update exams set results_released_at = now(), results_released_by = $2
          where id = $1 returning results_released_at`,
        [exam.id, actor.userId],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'exam.results_released',
        entityType: 'exam',
        entityId: exam.id,
        ...meta(request),
      });
      return { releasedAt: updated[0]!.results_released_at, idempotent: false };
    });

    return reply.send({ data });
  });

  app.get('/v1/exams/:id/results', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'exam.read');
    const params = idParams.safeParse(request.params);
    const query = resultsQuery.safeParse(request.query);
    if (!params.success || !query.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter rekap tidak valid', 400);
    }

    const payload = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const exam = await findExam(client, params.data.id);
      const { rows: examMeta } = await client.query<{
        subject_name: string;
        scheduled_start_at: string;
        passing_score: string | null;
      }>(
        `select s.name as subject_name, e.scheduled_start_at, e.passing_score
           from exams e join subjects s on s.id = e.subject_id where e.id = $1`,
        [exam.id],
      );
      const { rows } = await client.query<{
        id: string;
        full_name: string;
        nisn: string | null;
        class_name: string | null;
        status: string;
        score: string | null;
        correct_count: number | null;
        total_count: number | null;
        submitted_at: string | null;
        submit_reason: string | null;
        integrity_flag_count: number;
      }>(
        `select ep.id, s.full_name, s.nisn, ep.status, ep.score, ep.correct_count,
                ep.total_count, ep.submitted_at, ep.submit_reason, ep.integrity_flag_count,
                (select c.name
                   from student_enrollments en join classes c on c.id = en.class_id
                  where en.student_id = s.id and en.status = 'active'
                    and en.academic_year_id = e.academic_year_id
                  order by en.enrolled_at desc limit 1) as class_name
           from exam_participants ep
           join students s on s.id = ep.student_id
           join exams e on e.id = ep.exam_id
          where ep.exam_id = $1
          order by s.full_name`,
        [exam.id],
      );

      const resultRows: ResultRow[] = rows.map((row) => ({
        participantId: row.id,
        studentName: row.full_name,
        nisn: row.nisn,
        className: row.class_name,
        status: row.status,
        score: row.score === null ? null : Number(row.score),
        correctCount: row.correct_count,
        totalCount: row.total_count,
        submittedAt: row.submitted_at,
        submitReason: row.submit_reason,
        integrityFlagCount: row.integrity_flag_count,
      }));
      const passingScore =
        examMeta[0]?.passing_score == null ? null : Number(examMeta[0].passing_score);

      if (query.data.format !== 'json') {
        await writeAudit(client, {
          schoolId: request.auth.schoolId,
          actorUserId: request.auth.userId,
          action: 'exam.results_exported',
          entityType: 'exam',
          entityId: exam.id,
          after: { format: query.data.format, rows: resultRows.length },
          ...meta(request),
        });
      }

      return {
        exam: {
          id: exam.id,
          title: exam.title,
          subjectName: examMeta[0]?.subject_name ?? '',
          scheduledStartAt: examMeta[0]?.scheduled_start_at ?? exam.scheduled_start_at,
          passingScore,
        },
        summary: summarizeResults(resultRows, passingScore),
        rows: resultRows,
      };
    });

    if (query.data.format === 'json') return reply.send({ data: payload });

    const filename = `rekap-${payload.exam.id}.${query.data.format}`;
    if (query.data.format === 'xlsx') {
      const buffer = await buildResultsXlsx(payload.exam, payload.summary, payload.rows);
      return reply
        .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('content-disposition', `attachment; filename="${filename}"`)
        .send(buffer);
    }
    const pdf = await buildResultsPdf(payload.exam, payload.summary, payload.rows);
    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `attachment; filename="${filename}"`)
      .send(Buffer.from(pdf));
  });

  app.post('/v1/exams/:id/bulk-start', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'exam.manage');
    const params = idParams.safeParse(request.params);
    const body = bulkStartBody.safeParse(request.body ?? {});
    if (!params.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data mulai kelas tidak valid', 400);
    }

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const exam = await findExam(client, params.data.id);
      if (exam.status !== 'published') {
        throw new DomainError('EXAM_NOT_PUBLISHED', 'Ujian belum diterbitkan', 409);
      }
      const now = new Date();
      if (now < new Date(exam.scheduled_start_at)) {
        throw new DomainError('EXAM_NOT_STARTED', 'Ujian belum dimulai', 409);
      }
      if (now >= new Date(exam.scheduled_end_at)) {
        throw new DomainError('EXAM_CLOSED', 'Waktu ujian sudah berakhir', 409);
      }
      if (body.data.classId) {
        const { rowCount } = await client.query('select 1 from classes where id = $1', [
          body.data.classId,
        ]);
        if (!rowCount) throw new DomainError('CLASS_NOT_FOUND', 'Kelas tidak ditemukan', 404);
      }

      // Deadline sama untuk satu kelas; jangan memperpanjang peserta yang sudah mulai.
      const byDuration = new Date(now.getTime() + exam.duration_minutes * 60_000);
      const deadline =
        byDuration < new Date(exam.scheduled_end_at) ? byDuration : new Date(exam.scheduled_end_at);
      const target = body.data.classId
        ? `and exists (select 1 from student_enrollments en
                        where en.student_id = ep.student_id and en.class_id = $2
                          and en.status = 'active')`
        : '';
      const { rows } = await client.query<{ previous: string }>(
        `with target as (
           select ep.id, ep.status as previous
             from exam_participants ep
            where ep.exam_id = $1 and ep.status in ('invited', 'started') ${target}
         )
         update exam_participants ep
            set status = 'started',
                started_at = coalesce(ep.started_at, now()),
                server_deadline_at = coalesce(ep.server_deadline_at, $${body.data.classId ? 3 : 2})
           from target t
          where ep.id = t.id
          returning t.previous`,
        body.data.classId
          ? [exam.id, body.data.classId, deadline.toISOString()]
          : [exam.id, deadline.toISOString()],
      );
      const started = rows.filter((row) => row.previous === 'invited').length;
      const alreadyStarted = rows.length - started;

      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'exam.bulk_started',
        entityType: 'exam',
        entityId: exam.id,
        after: { classId: body.data.classId ?? null, started, alreadyStarted },
        ...meta(request),
      });

      return {
        started,
        alreadyStarted,
        serverDeadlineAt: deadline.toISOString(),
        scheduledEndAt: exam.scheduled_end_at,
        serverNow: now.toISOString(),
      };
    });

    return reply.send({ data });
  });

  app.get('/v1/exams/:id/monitor', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'exam.read');
    const params = idParams.safeParse(request.params);
    if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id ujian tidak valid', 400);

    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const exam = await findExam(client, params.data.id);
      const { rows } = await client.query<{
        id: string;
        full_name: string;
        nisn: string | null;
        class_name: string | null;
        status: string;
        started_at: string | null;
        submitted_at: string | null;
        server_deadline_at: string | null;
        last_seen_at: string | null;
        score: string | null;
        answered: number;
        flagged: number;
        flags: number;
      }>(
        `select ep.id, s.full_name, s.nisn, ep.status, ep.started_at, ep.submitted_at,
                ep.server_deadline_at, ep.last_seen_at, ep.score,
                (select count(*)::int from exam_answers a where a.participant_id = ep.id) as answered,
                (select count(*)::int from exam_answers a
                  where a.participant_id = ep.id and a.is_flagged) as flagged,
                (select count(*)::int from exam_events ev
                  where ev.participant_id = ep.id
                    and ev.type in ('screenshot_attempt', 'clock_tamper', 'duplicate_session')) as flags,
                (select c.name
                   from student_enrollments en join classes c on c.id = en.class_id
                  where en.student_id = s.id and en.status = 'active'
                    and en.academic_year_id = $2
                  order by en.enrolled_at desc limit 1) as class_name
           from exam_participants ep
           join students s on s.id = ep.student_id
          where ep.exam_id = $1
          order by s.full_name`,
        [exam.id, exam.academic_year_id],
      );

      const { rows: classes } = await client.query<{ id: string; name: string }>(
        `select c.id, c.name from exam_classes ec
           join classes c on c.id = ec.class_id
          where ec.exam_id = $1 order by c.name`,
        [exam.id],
      );

      const summary = {
        total: rows.length,
        invited: rows.filter((row) => row.status === 'invited').length,
        started: rows.filter((row) => row.status === 'started').length,
        submitted: rows.filter((row) => row.status === 'submitted').length,
        flags: rows.reduce((sum, row) => sum + row.flags, 0),
      };

      return {
        exam: {
          id: exam.id,
          title: exam.title,
          status: exam.status,
          scheduledStartAt: exam.scheduled_start_at,
          scheduledEndAt: exam.scheduled_end_at,
          durationMinutes: exam.duration_minutes,
        },
        summary,
        classes,
        serverNow: new Date().toISOString(),
        participants: rows.map((row) => ({
          participantId: row.id,
          studentName: row.full_name,
          nisn: row.nisn,
          className: row.class_name,
          status: row.status,
          startedAt: row.started_at,
          submittedAt: row.submitted_at,
          serverDeadlineAt: row.server_deadline_at,
          lastSeenAt: row.last_seen_at,
          score: row.score === null ? null : Number(row.score),
          answered: row.answered,
          flagged: row.flagged,
          integrityFlags: row.flags,
        })),
      };
    });

    return reply.send({ data });
  });

  app.post(
    '/v1/exams/:id/participants/:pid/extend',
    { preHandler: guard },
    async (request, reply) => {
      const actor = await authorize(deps.can, request, 'exam.manage');
      const params = participantParams.safeParse(request.params);
      const parsed = extendBody.safeParse(request.body);
      if (!params.success || !parsed.success) {
        throw new DomainError('VALIDATION_ERROR', 'Data perpanjangan tidak valid', 400);
      }

      const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
        await findExam(client, params.data.id);
        const { rows } = await client.query<{
          id: string;
          status: string;
          deadline: string | null;
        }>(
          `select id, status, server_deadline_at as deadline
             from exam_participants where id = $1 and exam_id = $2 for update`,
          [params.data.pid, params.data.id],
        );
        const participant = rows[0];
        if (!participant) {
          throw new DomainError('PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan', 404);
        }
        if (participant.status !== 'started') {
          throw new DomainError(
            'PARTICIPANT_NOT_STARTED',
            'Hanya peserta yang sedang mengerjakan',
            409,
          );
        }

        const { rows: updated } = await client.query<{ server_deadline_at: string }>(
          `update exam_participants
              set server_deadline_at = coalesce(server_deadline_at, now())
                                        + make_interval(mins => $2),
                  last_seen_at = now()
            where id = $1 returning server_deadline_at`,
          [participant.id, parsed.data.extraMinutes],
        );
        await client.query(
          `insert into exam_deadline_extensions
             (school_id, participant_id, extra_minutes, reason, granted_by)
           values ($1, $2, $3, $4, $5)`,
          [
            request.auth.schoolId,
            participant.id,
            parsed.data.extraMinutes,
            parsed.data.reason,
            actor.userId,
          ],
        );
        await writeAudit(client, {
          schoolId: request.auth.schoolId,
          actorUserId: actor.userId,
          action: 'exam.deadline_extended',
          entityType: 'exam_participant',
          entityId: participant.id,
          after: { extraMinutes: parsed.data.extraMinutes, reason: parsed.data.reason },
          ...meta(request),
        });

        return {
          participantId: participant.id,
          serverDeadlineAt: updated[0]!.server_deadline_at,
        };
      });

      return reply.send({ data });
    },
  );

  app.post(
    '/v1/exams/:id/participants/:pid/force-submit',
    { preHandler: guard },
    async (request, reply) => {
      const actor = await authorize(deps.can, request, 'exam.manage');
      const params = participantParams.safeParse(request.params);
      if (!params.success) throw new DomainError('VALIDATION_ERROR', 'Id tidak valid', 400);

      const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
        await findExam(client, params.data.id);
        const { rows } = await client.query<{
          id: string;
          status: string;
          score: string | null;
          correct_count: number | null;
          total_count: number | null;
          answer_key: PackagePayload | null;
        }>(
          `select ep.id, ep.status, ep.score, ep.correct_count, ep.total_count, v.answer_key
             from exam_participants ep
             left join exam_package_versions v on v.id = ep.package_version_id
            where ep.id = $1 and ep.exam_id = $2 for update of ep`,
          [params.data.pid, params.data.id],
        );
        const participant = rows[0];
        if (!participant) {
          throw new DomainError('PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan', 404);
        }
        if (participant.status === 'submitted') {
          return {
            alreadySubmitted: true,
            score: Number(participant.score ?? 0),
            correctCount: participant.correct_count ?? 0,
            totalCount: participant.total_count ?? 0,
          };
        }
        if (!participant.answer_key) {
          throw new DomainError('PACKAGE_MISSING', 'Paket ujian tidak tersedia', 409);
        }

        const { rows: answers } = await client.query<{
          question_id: string;
          selected_option_id: string | null;
        }>('select question_id, selected_option_id from exam_answers where participant_id = $1', [
          participant.id,
        ]);
        const result = gradeAnswers(
          participant.answer_key.questions,
          answers.map((answer) => ({
            questionId: answer.question_id,
            selectedOptionId: answer.selected_option_id,
          })),
        );

        await client.query(
          `update exam_participants
              set status = 'submitted', submitted_at = now(), submit_reason = 'forced',
                  score = $2, correct_count = $3, total_count = $4,
                  session_token_hash = null, last_seen_at = now()
            where id = $1`,
          [participant.id, result.score, result.correctCount, result.totalCount],
        );
        await writeAudit(client, {
          schoolId: request.auth.schoolId,
          actorUserId: actor.userId,
          action: 'exam.participant_forced_submit',
          entityType: 'exam_participant',
          entityId: participant.id,
          after: { score: result.score, correctCount: result.correctCount },
          ...meta(request),
        });

        return {
          alreadySubmitted: false,
          score: result.score,
          correctCount: result.correctCount,
          totalCount: result.totalCount,
        };
      });

      return reply.send({ data });
    },
  );
}
