import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit.js';
import { hashPassword } from '../auth/password.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { formatUsername, generatePassword, usernamePrefix } from '../identity/credentials.js';
import { nextSequence } from '../identity/sequence.js';

export type GuardianRelation = 'ayah' | 'ibu' | 'wali';

export interface GuardianSpec {
  relation: GuardianRelation;
  isPrimary?: boolean | undefined;
  guardianId?: string | undefined;
  fullName?: string | undefined;
  phone?: string | undefined;
  occupation?: string | undefined;
  address?: string | undefined;
}

export interface StudentSpec {
  fullName: string;
  nisn?: string | undefined;
  nis?: string | undefined;
  gender?: 'L' | 'P' | undefined;
  birthDate?: string | undefined;
  birthPlace?: string | undefined;
  address?: string | undefined;
  classId?: string | undefined;
  guardians?: GuardianSpec[] | undefined;
}

export interface Credential {
  username: string;
  temporaryPassword: string;
}

export interface StudentResult {
  id: string;
  fullName: string;
  nisn: string | null;
  nis: string | null;
  gender: 'L' | 'P' | null;
  status: string;
  classId: string | null;
  qrToken: string;
  credentials: Credential;
  guardians: { id: string; fullName: string; credentials?: Credential }[];
}

export interface RequestMeta {
  ip: string;
  userAgent: string | null;
}

interface SchoolRow {
  code: string;
  username_prefix: string | null;
}

interface NewUser {
  id: string;
  username: string;
  credential: Credential;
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

async function createAccount(
  client: PoolClient,
  schoolId: string,
  school: SchoolRow,
  role: 'student' | 'guardian',
  fullName: string,
  password: string,
  passwordHash: string,
  issuedBy: string,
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
    [schoolId, id, role, username, issuedBy],
  );

  return { id, username, credential: { username, temporaryPassword: password } };
}

/**
 * Satu siswa + akun + wali + enrollment dalam satu transaksi tenant.
 * Hash Argon2 dibuat sebelum transaksi agar koneksi tidak tertahan.
 */
export async function registerStudent(
  pool: Pool,
  schoolId: string,
  actorUserId: string,
  spec: StudentSpec,
  meta: RequestMeta,
): Promise<StudentResult> {
  const studentPassword = generatePassword();
  const studentHash = await hashPassword(studentPassword);

  const newGuardians = (spec.guardians ?? []).filter((guardian) => guardian.fullName);
  const guardianPasswords: string[] = [];
  const guardianHashes: string[] = [];
  for (let index = 0; index < newGuardians.length; index += 1) {
    const password = generatePassword();
    guardianPasswords.push(password);
    guardianHashes.push(await hashPassword(password));
  }

  return withTenant(pool, schoolId, async (client) => {
    const school = await schoolOf(client, schoolId);

    let yearId: string | null = null;
    if (spec.classId) {
      const { rows } = await client.query<{ academic_year_id: string }>(
        'select academic_year_id from classes where id = $1',
        [spec.classId],
      );
      if (!rows[0]) throw new DomainError('CLASS_NOT_FOUND', 'Kelas tidak ada', 404);
      yearId = rows[0].academic_year_id;
    }

    const studentUser = await createAccount(
      client,
      schoolId,
      school,
      'student',
      spec.fullName,
      studentPassword,
      studentHash,
      actorUserId,
    );

    const { rows: students } = await client
      .query<{ id: string; qr_token: string }>(
        `insert into students (school_id, user_id, nisn, nis, full_name, gender,
                               birth_date, birth_place, address, qr_token)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         returning id, qr_token`,
        [
          schoolId,
          studentUser.id,
          spec.nisn ?? null,
          spec.nis ?? null,
          spec.fullName,
          spec.gender ?? null,
          spec.birthDate ?? null,
          spec.birthPlace ?? null,
          spec.address ?? null,
          randomBytes(32).toString('base64url'),
        ],
      )
      .catch((error) => conflict(error, 'NISN sudah dipakai siswa lain'));
    const student = students[0]!;

    if (yearId && spec.classId) {
      await client.query(
        `insert into student_enrollments (school_id, student_id, class_id, academic_year_id)
         values ($1, $2, $3, $4)`,
        [schoolId, student.id, spec.classId, yearId],
      );
    }

    const createdGuardians: StudentResult['guardians'] = [];
    let newIndex = 0;

    for (const input of spec.guardians ?? []) {
      let guardianId = input.guardianId ?? null;
      let guardianName: string;

      if (input.guardianId) {
        const { rows } = await client.query<{ full_name: string }>(
          'select full_name from guardians where id = $1',
          [input.guardianId],
        );
        if (!rows[0]) throw new DomainError('GUARDIAN_NOT_FOUND', 'Wali tidak ada', 404);
        guardianName = rows[0].full_name;
      } else {
        const user = await createAccount(
          client,
          schoolId,
          school,
          'guardian',
          input.fullName!,
          guardianPasswords[newIndex]!,
          guardianHashes[newIndex]!,
          actorUserId,
        );
        newIndex += 1;
        const { rows } = await client.query<{ id: string }>(
          `insert into guardians (school_id, user_id, full_name, phone, occupation, address)
           values ($1, $2, $3, $4, $5, $6) returning id`,
          [
            schoolId,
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
          [schoolId, guardianId, student.id, input.relation, input.isPrimary ?? false],
        )
        .catch((error) => conflict(error, 'Wali sudah tertaut ke siswa ini'));

      if (input.guardianId) {
        createdGuardians.push({ id: guardianId!, fullName: guardianName });
      }
    }

    await writeAudit(client, {
      schoolId,
      actorUserId,
      action: 'student.created',
      entityType: 'student',
      entityId: student.id,
      after: { fullName: spec.fullName, nisn: spec.nisn ?? null, classId: spec.classId ?? null },
      ...meta,
    });

    return {
      id: student.id,
      fullName: spec.fullName,
      nisn: spec.nisn ?? null,
      nis: spec.nis ?? null,
      gender: spec.gender ?? null,
      status: 'active',
      classId: spec.classId ?? null,
      qrToken: student.qr_token,
      credentials: studentUser.credential,
      guardians: createdGuardians,
    };
  });
}
