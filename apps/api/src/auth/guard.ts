import type { FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { withPlatform, withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import { verifyAccessToken } from './tokens.js';

export interface AuthContext {
  userId: string;
  schoolId: string;
  sessionId: string;
  username: string;
  fullName: string;
  mustChangePassword: boolean;
}

export interface PlatformAuthContext {
  userId: string;
  sessionId: string;
  username: string;
  fullName: string;
  mustChangePassword: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Diisi `requireAuth`; route tanpa guard tidak boleh membacanya. */
    auth: AuthContext;
    /** Diisi `requirePlatformAuth`; route tanpa guard tidak boleh membacanya. */
    platform: PlatformAuthContext;
  }
}

export interface GuardDeps {
  pool: Pool;
  secret: string;
}

interface GuardRow {
  id: string;
  username: string;
  full_name: string;
  must_change_password: boolean;
  user_status: string;
  school_status: string;
}

type PlatformGuardRow = Omit<GuardRow, 'school_status'>;

const unauthorized = (): DomainError =>
  new DomainError('UNAUTHORIZED', 'Token tidak valid, kedaluwarsa, atau sesi sudah berakhir', 401);

/**
 * Verifikasi tanda tangan JWT saja tidak cukup: sesi dan status sekolah dibaca
 * dari DB, sehingga logout, rotasi token, dan penangguhan sekolah berlaku seketika.
 */
export function requireAuth(deps: GuardDeps) {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
    const claims = token ? await verifyAccessToken(deps.secret, token) : null;
    // Token platform tidak boleh dipakai di rute tenant.
    if (!claims || claims.schoolId === null) throw unauthorized();

    const row = await withTenant(deps.pool, claims.schoolId, async (client) => {
      const { rows } = await client.query<GuardRow>(
        `select u.id, u.username, u.full_name, u.must_change_password,
                u.status as user_status, sc.status as school_status
           from sessions s
           join users u on u.id = s.user_id
           join schools sc on sc.id = s.school_id
          where s.id = $1 and u.id = $2
            and s.revoked_at is null and s.expires_at > now()`,
        [claims.sessionId, claims.userId],
      );
      return rows[0] ?? null;
    });

    if (!row || row.user_status !== 'active') throw unauthorized();
    if (row.school_status !== 'active') {
      throw new DomainError('SCHOOL_SUSPENDED', 'Sekolah tidak aktif', 403);
    }

    request.auth = {
      userId: row.id,
      schoolId: claims.schoolId,
      sessionId: claims.sessionId,
      username: row.username,
      fullName: row.full_name,
      mustChangePassword: row.must_change_password,
    };
  };
}

/** Sesi platform: school_id dan users.school_id sama-sama NULL. */
export function requirePlatformAuth(deps: GuardDeps) {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
    const claims = token ? await verifyAccessToken(deps.secret, token) : null;
    if (!claims || claims.schoolId !== null) throw unauthorized();

    const row = await withPlatform(deps.pool, async (client) => {
      const { rows } = await client.query<PlatformGuardRow>(
        `select u.id, u.username, u.full_name, u.must_change_password,
                u.status as user_status
           from sessions s
           join users u on u.id = s.user_id
          where s.id = $1 and u.id = $2
            and s.school_id is null and u.school_id is null
            and s.revoked_at is null and s.expires_at > now()`,
        [claims.sessionId, claims.userId],
      );
      return rows[0] ?? null;
    });

    if (!row || row.user_status !== 'active') throw unauthorized();

    request.platform = {
      userId: row.id,
      sessionId: claims.sessionId,
      username: row.username,
      fullName: row.full_name,
      mustChangePassword: row.must_change_password,
    };
  };
}
