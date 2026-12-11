import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { hashPassword } from '../auth/password.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { generatePassword } from '../identity/credentials.js';
import type { Can } from '../rbac/can.js';
import { parseCsv, rowToSpec } from './csv.js';
import { buildQrCard, buildQrCardSheet } from './qr-card.js';
import { registerStudent, type RequestMeta } from './service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Batas per request: Argon2 per akun + timeout proxy 100 detik. */
const MAX_IMPORT_ROWS = 200;
/** Satu kelas normalnya < 40 siswa; batas ini menjaga waktu hash Argon2. */
const MAX_EXPORT_ROWS = 60;

const exportCredentialsBody = z.object({ classId: z.string().regex(UUID) });

const qrSheetQuery = z.object({ classId: z.string().regex(UUID) });

/** Batas cetak massal per permintaan; satu sekolah normalnya < 300 siswa. */
const MAX_QR_SHEET = 200;

const guardianInput = z
  .object({
    relation: z.enum(['ayah', 'ibu', 'wali']),
    isPrimary: z.boolean().optional(),
    guardianId: z.string().regex(UUID).optional(),
    fullName: z.string().min(1).max(200).optional(),
    phone: z.string().max(50).optional(),
    occupation: z.string().max(100).optional(),
    address: z.string().max(500).optional(),
  })
  .refine((value) => Boolean(value.guardianId) !== Boolean(value.fullName), {
    message: 'Isi guardianId untuk wali lama atau fullName untuk wali baru, jangan keduanya',
  });

const studentBody = z.object({
  fullName: z.string().min(1).max(200),
  nisn: z.string().min(1).max(30).optional(),
  nis: z.string().min(1).max(30).optional(),
  gender: z.enum(['L', 'P']).optional(),
  birthDate: z.string().regex(DATE).optional(),
  birthPlace: z.string().max(100).optional(),
  address: z.string().max(500).optional(),
  classId: z.string().regex(UUID).optional(),
  guardians: z.array(guardianInput).max(4).optional(),
});

const importBody = z.object({ csv: z.string().min(1).max(2_000_000) });

const idParams = z.object({ id: z.string().regex(UUID) });
const transferBody = z.object({ classId: z.string().regex(UUID) });

const listQuery = z.object({
  q: z.string().min(1).max(100).optional(),
  classId: z.string().regex(UUID).optional(),
  status: z.enum(['active', 'inactive', 'graduated']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

interface StudentListRow {
  id: string;
  full_name: string;
  nisn: string | null;
  nis: string | null;
  gender: string | null;
  status: string;
  username: string;
  class_id: string | null;
  class_name: string | null;
}

interface CardRow {
  school_name: string;
  full_name: string;
  nisn: string | null;
  qr_token: string;
  class_name: string | null;
}

export interface StudentDeps {
  pool: Pool;
  secret: string;
  can: Can;
}

function meta(request: FastifyRequest): RequestMeta {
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

interface ImportReportRow {
  line: number;
  status: 'ok' | 'error';
  id?: string;
  name?: string;
  username?: string;
  temporaryPassword?: string;
  guardianCredentials?: { username: string; temporaryPassword: string }[];
  code?: string;
  message?: string;
}

export function registerStudentRoutes(app: FastifyInstance, deps: StudentDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/students', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'student.read');
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter daftar siswa tidak valid', 400);
    }
    const { q, classId, status, limit, offset } = parsed.data;

    const rows = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<StudentListRow>(
        `select s.id, s.full_name, s.nisn, s.nis, s.gender, s.status,
                u.username, e.class_id, e.class_name
           from students s
           join users u on u.id = s.user_id
           left join lateral (
             select en.class_id, c.name as class_name
               from student_enrollments en
               join classes c on c.id = en.class_id
              where en.student_id = s.id and en.status = 'active'
              order by en.enrolled_at desc
              limit 1
           ) e on true
          where ($1::text is null or s.full_name ilike '%' || $1 || '%'
                 or s.nisn ilike '%' || $1 || '%' or u.username ilike '%' || $1 || '%')
            and ($2::uuid is null or e.class_id = $2)
            and ($3::text is null or s.status = $3)
          order by s.full_name
          limit $4 offset $5`,
        [q ?? null, classId ?? null, status ?? null, limit, offset],
      );
      return rows;
    });

    return reply.send({ data: rows, meta: { limit, offset, count: rows.length } });
  });

  app.post('/v1/students', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'student.manage');
    const parsed = studentBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data siswa tidak valid', 400);
    }

    const student = await registerStudent(
      deps.pool,
      request.auth.schoolId,
      actor.userId,
      parsed.data,
      meta(request),
    );
    return reply.status(201).send({ data: student });
  });

  app.post('/v1/students/import', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'student.manage');
    const body = importBody.safeParse(request.body);
    if (!body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Body harus berisi field csv', 400);
    }

    const { rows } = parseCsv(body.data.csv);
    if (rows.length === 0) {
      throw new DomainError('VALIDATION_ERROR', 'CSV tidak berisi baris data', 400);
    }
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new DomainError(
        'TOO_MANY_ROWS',
        `Maksimal ${MAX_IMPORT_ROWS} baris per unggahan; pecah filenya`,
        400,
      );
    }

    // Kelas hanya dari tahun ajaran aktif, sesuai docs/04 F.4.
    const classes = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const result = await client.query<{ id: string; name: string }>(
        `select c.id, c.name
           from classes c
           join academic_years y on y.id = c.academic_year_id
          where y.is_active`,
      );
      return result.rows;
    });
    const classIdByName = new Map(
      classes.map((row) => [row.name.trim().toLowerCase(), row.id] as const),
    );

    const report: ImportReportRow[] = [];
    const requestMeta = meta(request);

    for (const row of rows) {
      try {
        const spec = rowToSpec(row.values, classIdByName);
        const student = await registerStudent(
          deps.pool,
          request.auth.schoolId,
          actor.userId,
          spec,
          requestMeta,
        );
        report.push({
          line: row.line,
          status: 'ok',
          id: student.id,
          name: spec.fullName,
          username: student.credentials.username,
          temporaryPassword: student.credentials.temporaryPassword,
          guardianCredentials: student.guardians
            .map((guardian) => guardian.credentials)
            .filter((value): value is { username: string; temporaryPassword: string } => !!value),
        });
      } catch (error) {
        const domain = error instanceof DomainError;
        report.push({
          line: row.line,
          status: 'error',
          code: domain ? error.code : 'ERROR',
          message: domain ? error.message : 'Baris gagal disimpan',
        });
      }
    }

    const created = report.filter((row) => row.status === 'ok').length;
    const failed = report.length - created;

    await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'student.imported',
        entityType: 'student_import',
        after: { created, failed },
        ...requestMeta,
      });
    });

    return reply.send({ data: { total: report.length, created, failed, rows: report } });
  });

  app.get('/v1/students/qr-cards.pdf', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'student.read');
    const parsed = qrSheetQuery.safeParse(request.query);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'classId wajib diisi', 400);
    }

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows: classes } = await client.query<{ id: string; name: string }>(
        'select id, name from classes where id = $1',
        [parsed.data.classId],
      );
      const targetClass = classes[0];
      if (!targetClass) {
        throw new DomainError('CLASS_NOT_FOUND', 'Kelas tidak ditemukan', 404);
      }

      const { rows } = await client.query<CardRow>(
        `select sc.name as school_name, s.full_name, s.nisn, s.qr_token, c.name as class_name
           from students s
           join schools sc on sc.id = s.school_id
           join student_enrollments e on e.student_id = s.id and e.status = 'active'
           join classes c on c.id = e.class_id
          where e.class_id = $1
          order by s.full_name`,
        [targetClass.id],
      );
      return { targetClass, rows };
    });

    if (result.rows.length === 0) {
      throw new DomainError('CLASS_EMPTY', 'Belum ada siswa aktif di kelas ini', 409);
    }
    if (result.rows.length > MAX_QR_SHEET) {
      throw new DomainError(
        'TOO_MANY_ROWS',
        `Maksimal ${MAX_QR_SHEET} kartu per unduhan; pilih kelas lain`,
        400,
      );
    }

    const pdf = await buildQrCardSheet(
      result.rows.map((row) => ({
        schoolName: row.school_name,
        studentName: row.full_name,
        nisn: row.nisn,
        className: row.class_name,
        qrToken: row.qr_token,
      })),
    );

    return reply
      .header('content-type', 'application/pdf')
      .header(
        'content-disposition',
        `inline; filename="kartu-${result.targetClass.name.replaceAll(' ', '-')}.pdf"`,
      )
      .send(Buffer.from(pdf));
  });

  app.get('/v1/students/:id/qr-card.pdf', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'student.read');
    const params = idParams.safeParse(request.params);
    if (!params.success) {
      throw new DomainError('VALIDATION_ERROR', 'Id siswa tidak valid', 400);
    }

    const row = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<CardRow>(
        `select sc.name as school_name, s.full_name, s.nisn, s.qr_token,
                (select c.name
                   from student_enrollments e
                   join classes c on c.id = e.class_id
                  where e.student_id = s.id and e.status = 'active'
                  order by e.enrolled_at desc
                  limit 1) as class_name
           from students s
           join schools sc on sc.id = s.school_id
          where s.id = $1`,
        [params.data.id],
      );
      return rows[0] ?? null;
    });
    if (!row) throw new DomainError('STUDENT_NOT_FOUND', 'Siswa tidak ada', 404);

    const pdf = await buildQrCard({
      schoolName: row.school_name,
      studentName: row.full_name,
      nisn: row.nisn,
      className: row.class_name,
      qrToken: row.qr_token,
    });

    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `inline; filename="kartu-${params.data.id}.pdf"`)
      .send(Buffer.from(pdf));
  });

  app.post('/v1/students/:id/transfer', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'student.manage');
    const params = idParams.safeParse(request.params);
    const body = transferBody.safeParse(request.body);
    if (!params.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data pindah kelas tidak valid', 400);
    }
    const { id } = params.data;
    const { classId } = body.data;

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const student = await client.query('select 1 from students where id = $1', [id]);
      if (!student.rowCount) {
        throw new DomainError('STUDENT_NOT_FOUND', 'Siswa tidak ada', 404);
      }

      const { rows: classes } = await client.query<{ academic_year_id: string }>(
        'select academic_year_id from classes where id = $1',
        [classId],
      );
      if (!classes[0]) throw new DomainError('CLASS_NOT_FOUND', 'Kelas tidak ada', 404);
      const yearId = classes[0].academic_year_id;

      const { rows: current } = await client.query<{ id: string; class_id: string }>(
        `select id, class_id from student_enrollments
          where student_id = $1 and academic_year_id = $2 and status = 'active'
          for update`,
        [id, yearId],
      );
      const previous = current[0] ?? null;

      // Idempoten: sudah di kelas tujuan, tidak membuat baris baru.
      if (previous?.class_id === classId) {
        return { studentId: id, classId, moved: false, previousClassId: previous.class_id };
      }

      if (previous) {
        await client.query("update student_enrollments set status = 'transferred' where id = $1", [
          previous.id,
        ]);
      }
      await client.query(
        `insert into student_enrollments (school_id, student_id, class_id, academic_year_id)
         values ($1, $2, $3, $4)`,
        [request.auth.schoolId, id, classId, yearId],
      );

      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'student.transferred',
        entityType: 'student',
        entityId: id,
        before: { classId: previous?.class_id ?? null },
        after: { classId },
        ...meta(request),
      });

      return { studentId: id, classId, moved: true, previousClassId: previous?.class_id ?? null };
    });

    return reply.send({ data: result });
  });

  app.post('/v1/students/credentials/export', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'user.reset_password');
    const body = exportCredentialsBody.safeParse(request.body);
    if (!body.success) {
      throw new DomainError('VALIDATION_ERROR', 'classId wajib diisi', 400);
    }
    const requestMeta = meta(request);

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows: classes } = await client.query<{ id: string; name: string }>(
        'select id, name from classes where id = $1',
        [body.data.classId],
      );
      const targetClass = classes[0];
      if (!targetClass) {
        throw new DomainError('CLASS_NOT_FOUND', 'Kelas tidak ditemukan', 404);
      }

      const { rows: students } = await client.query<{
        id: string;
        full_name: string;
        nisn: string | null;
        user_id: string;
        username: string;
      }>(
        `select st.id, st.full_name, st.nisn, u.id as user_id, u.username
             from students st
             join users u on u.id = st.user_id
             join student_enrollments e on e.student_id = st.id
            where e.class_id = $1 and e.status = 'active'
            order by st.full_name`,
        [targetClass.id],
      );
      if (students.length === 0) {
        throw new DomainError('CLASS_EMPTY', 'Belum ada siswa aktif di kelas ini', 409);
      }
      if (students.length > MAX_EXPORT_ROWS) {
        throw new DomainError(
          'TOO_MANY_ROWS',
          `Maksimal ${MAX_EXPORT_ROWS} siswa per unduhan; pilih kelas lain`,
          400,
        );
      }

      const exported: {
        studentId: string;
        fullName: string;
        nisn: string | null;
        username: string;
        temporaryPassword: string;
      }[] = [];

      for (const student of students) {
        const temporaryPassword = generatePassword();
        await client.query(
          `update users
                set password_hash = $1, must_change_password = true,
                    failed_attempts = 0, locked_until = null
              where id = $2`,
          [await hashPassword(temporaryPassword), student.user_id],
        );
        await client.query(
          `insert into credential_issuances
               (school_id, user_id, role, username, issued_by, delivered_via)
             values ($1, $2, 'student', $3, $4, 'ui_once')`,
          [request.auth.schoolId, student.user_id, student.username, actor.userId],
        );
        exported.push({
          studentId: student.id,
          fullName: student.full_name,
          nisn: student.nisn,
          username: student.username,
          temporaryPassword,
        });
      }

      await client.query(
        `update sessions set revoked_at = now()
            where user_id = any($1::uuid[]) and revoked_at is null`,
        [students.map((student) => student.user_id)],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'student.credentials_exported',
        entityType: 'class',
        entityId: targetClass.id,
        after: { className: targetClass.name, count: exported.length },
        ...requestMeta,
      });

      return { classId: targetClass.id, className: targetClass.name, rows: exported };
    });

    reply.header('Cache-Control', 'no-store');
    return reply.send({ data: { ...result, count: result.rows.length } });
  });
}
