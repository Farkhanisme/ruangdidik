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

export interface ExamDeps {
  pool: Pool;
  secret: string;
  can: Can;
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

export function registerExamRoutes(app: FastifyInstance, deps: ExamDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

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
}
