import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_DAYS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * Prefix school_id (bukan rahasia) dipakai untuk menyetel konteks tenant sebelum
 * mencari sesi; rahasianya hanya bagian kedua. DB hanya menyimpan hash.
 */
export function createRefreshToken(schoolId: string): { token: string; hash: string } {
  const token = `${schoolId}.${randomBytes(32).toString('base64url')}`;
  return { token, hash: sha256(token) };
}

export function parseRefreshToken(token: string): { schoolId: string; hash: string } | null {
  if (token.length > 200) return null;
  const schoolId = token.slice(0, token.indexOf('.'));
  if (!UUID.test(schoolId)) return null;
  return { schoolId, hash: sha256(token) };
}

export interface AccessClaims {
  userId: string;
  sessionId: string;
  schoolId: string;
}

export function signAccessToken(secret: string, claims: AccessClaims): Promise<string> {
  return new SignJWT({ sid: claims.sessionId, school: claims.schoolId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_SECONDS}s`)
    .sign(new TextEncoder().encode(secret));
}

/** null = token tidak sah; pemanggil membalas 401, bukan 500. */
export async function verifyAccessToken(
  secret: string,
  token: string,
): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ['HS256'],
    });
    const { sub, sid, school } = payload;
    if (typeof sub !== 'string' || typeof sid !== 'string' || typeof school !== 'string') {
      return null;
    }
    // school_id ikut disetel sebagai konteks RLS; bentuk asing akan error cast di DB.
    if (!UUID.test(school) || !UUID.test(sid)) return null;
    return { userId: sub, sessionId: sid, schoolId: school };
  } catch {
    return null;
  }
}
