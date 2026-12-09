import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { hashPassword } from '../auth/password.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { formatUsername, generatePassword, usernamePrefix } from '../identity/credentials.js';
import { nextSequence } from '../identity/sequence.js';
import type { Can } from '../rbac/can.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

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

export interface StudentDeps {
  pool: Pool;
  secret: string;
  can: Can;
}

interface SchoolRow {
  code: string;
  username_prefix: string | null;
}

interface Credential {
  username: string;
  temporaryPassword: string;
}

interface NewUser {
  id: string;
  username: string;
  credential: Credential;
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

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: string }).code === '23505';

const conflict = (error: unknown, message: string): never => {
  if (isUniqueViolation(error)) throw new DomainError('DUPLICATE', message, 409);
  throw error;
};

async function schoolOf(client: PoolClient, schoolId: string): Promise<SchoolRow> {
  const { rows } = await client.query<SchoolRow>(
    'select code, username_prefix from schools where id = $1',
    [schoolId],
  );
  if (!rows[0]) throw new DomainError('SCHOOL_NOT_FOUND', 'Sekolah tidak ditemukan', 404);
  return rows[0];
}

/**
 * Akun baru: username berurutan + password sementara yang hanya dikembalikan
 * sekali. Hash dibuat sebelum transaksi agar Argon2 tidak menahan koneksi.
 */
async function createAccount(
  client: PoolClient,
  schoolId: string,
  school: SchoolRow,
  role: 'student' | 'guardian',
  fullName: string,
  temporaryPassword: string,
  passwordHash: string,
): Promise<NewUser> {
  const sequence = await nextSequence(client, schoolId, role);
  const username = formatUsername(
    usernamePrefix(school.code, school.username_prefix),
    role,
    sequence,
  );

  const { rows } = await client.query<{ id: string }>(
    `insert into users (school_id, username, password_hash, full_name)
     values ($1, $2, $3, $4) returning id`,
    [schoolId, username, passwordHash, fullName],
  );
  const id = rows[0]!.id;

  await client.query('insert into user_roles (school_id, user_id, role) values ($1, $2, $3)', [
    schoolId,
    id,
    role,
  ]);
  await client.query(
    `insert into credential_issuances (school_id, user_id, role, username, issued_by, delivered_via)
     values ($1, $2, $3, $4, $5, 'ui_once')`,
    [schoolId, id, role, username, null],
  );

  return { id, username, credential: { username, temporaryPassword } };
}

export function registerStudentRoutes(app: FastifyInstance, deps: StudentDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.post('/v1/students', { preHandler: guard }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'student.manage');
    const parsed = studentBody.safeParse(request.body);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data siswa tidak valid', 400);
    }
    const { fullName, nisn, nis, gender, birthDate, birthPlace, address, classId, guardians } =
      parsed.data;

    // Argon2 di luar transaksi.
    const studentPassword = generatePassword();
    const studentHash = await hashPassword(studentPassword);
    const newGuardians = (guardians ?? []).filter((guardian) => guardian.fullName);
    const guardianPasswords: string[] = [];
    const guardianHashes: string[] = [];
    for (let index = 0; index < newGuardians.length; index += 1) {
      const password = generatePassword();
      guardianPasswords.push(password);
      guardianHashes.push(await hashPassword(password));
    }

    const result = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const school = await schoolOf(client, request.auth.schoolId);

      let yearId: string | null = null;
      if (classId) {
        const { rows } = await client.query<{ academic_year_id: string }>(
          'select academic_year_id from classes where id = $1',
          [classId],
        );
        if (!rows[0]) throw new DomainError('CLASS_NOT_FOUND', 'Kelas tidak ada', 404);
        yearId = rows[0].academic_year_id;
      }

      const studentUser = await createAccount(
        client,
        request.auth.schoolId,
        school,
        'student',
        fullName,
        studentPassword,
        studentHash,
      );

      const { rows: students } = await client
        .query<{ id: string; qr_token: string }>(
          `insert into students (school_id, user_id, nisn, nis, full_name, gender,
                                 birth_date, birth_place, address, qr_token)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           returning id, qr_token`,
          [
            request.auth.schoolId,
            studentUser.id,
            nisn ?? null,
            nis ?? null,
            fullName,
            gender ?? null,
            birthDate ?? null,
            birthPlace ?? null,
            address ?? null,
            randomBytes(32).toString('base64url'),
          ],
        )
        .catch((error) => conflict(error, 'NISN sudah dipakai siswa lain'));
      const student = students[0]!;

      if (yearId && classId) {
        await client.query(
          `insert into student_enrollments (school_id, student_id, class_id, academic_year_id)
           values ($1, $2, $3, $4)`,
          [request.auth.schoolId, student.id, classId, yearId],
        );
      }

      const createdGuardians: {
        id: string;
        fullName: string;
        credentials?: Credential;
      }[] = [];

      let newIndex = 0;
      for (const input of guardians ?? []) {
        let guardianId = input.guardianId ?? null;
        let guardianName: string;

        if (input.guardianId) {
          const { rows } = await client.query<{ id: string; full_name: string }>(
            'select id, full_name from guardians where id = $1',
            [input.guardianId],
          );
          if (!rows[0]) throw new DomainError('GUARDIAN_NOT_FOUND', 'Wali tidak ada', 404);
          guardianName = rows[0].full_name;
        } else {
          const user = await createAccount(
            client,
            request.auth.schoolId,
            school,
            'guardian',
            input.fullName!,
            guardianPasswords[newIndex]!,
            guardianHashes[newIndex]!,
          );
          newIndex += 1;
          const { rows } = await client.query<{ id: string }>(
            `insert into guardians (school_id, user_id, full_name, phone, occupation, address)
             values ($1, $2, $3, $4, $5, $6) returning id`,
            [
              request.auth.schoolId,
              user.id,
              input.fullName,
              input.phone ?? null,
              input.occupation ?? null,
              input.address ?? null,
            ],
          );
          guardianId = rows[0]!.id;
          guardianName = input.fullName!;
          createdGuardians.push({
            id: guardianId,
            fullName: guardianName,
            credentials: user.credential,
          });
        }

        await client
          .query(
            `insert into guardian_students (school_id, guardian_id, student_id, relation, is_primary)
             values ($1, $2, $3, $4, $5)`,
            [
              request.auth.schoolId,
              guardianId,
              student.id,
              input.relation,
              input.isPrimary ?? false,
            ],
          )
          .catch((error) => conflict(error, 'Wali sudah tertaut ke siswa ini'));

        if (input.guardianId) {
          createdGuardians.push({ id: guardianId!, fullName: guardianName });
        }
      }

      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'student.created',
        entityType: 'student',
        entityId: student.id,
        after: { fullName, nisn: nisn ?? null, classId: classId ?? null },
        ...meta(request),
      });

      return {
        id: student.id,
        fullName,
        nisn: nisn ?? null,
        nis: nis ?? null,
        gender: gender ?? null,
        status: 'active',
        classId: classId ?? null,
        qrToken: student.qr_token,
        credentials: studentUser.credential,
        guardians: createdGuardians,
      };
    });

    return reply.status(201).send({ data: result });
  });
}
