import type { FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { DomainError } from '../errors.js';

export interface AccessConfig {
  /** Contoh: https://tim.cloudflareaccess.com */
  teamDomain: string;
  /** Application Audience (AUD) tag; satu per Access application. */
  audience: string | string[];
}

export type AccessVerifier = (token: string) => Promise<boolean>;

/**
 * Cloudflare Access sudah memblokir di edge; verifikasi JWT di sini adalah lapisan
 * kedua agar origin tetap tertutup bila Access application salah konfigurasi.
 */
export function cloudflareAccess(config: AccessConfig, keys?: JWTVerifyGetKey): AccessVerifier {
  const teamDomain = config.teamDomain.replace(/\/+$/, '');
  const jwks = keys ?? createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));

  return async (token) => {
    try {
      await jwtVerify(token, jwks, { issuer: teamDomain, audience: config.audience });
      return true;
    } catch {
      return false;
    }
  };
}

export function requirePlatformAccess(verify: AccessVerifier) {
  return async (request: FastifyRequest): Promise<void> => {
    const raw = request.headers['cf-access-jwt-assertion'];
    const token = Array.isArray(raw) ? raw[0] : raw;
    if (!token || !(await verify(token))) {
      throw new DomainError('ACCESS_DENIED', 'Akses platform ditolak', 403);
    }
  };
}
