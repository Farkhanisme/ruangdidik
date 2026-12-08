import { jwtVerify } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_TTL_SECONDS,
  createRefreshToken,
  parseRefreshToken,
  signAccessToken,
} from './tokens.js';

const SCHOOL = '11111111-1111-4111-8111-111111111111';
const SECRET = 'rahasia-uji-yang-cukup-panjang-32';

describe('refresh token', () => {
  it('memuat school_id di prefix dan hanya hash yang disimpan', () => {
    const { token, hash } = createRefreshToken(SCHOOL);

    expect(token.startsWith(`${SCHOOL}.`)).toBe(true);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(token).not.toContain(hash);
    expect(parseRefreshToken(token)).toEqual({ schoolId: SCHOOL, hash });
  });

  it('menolak token dengan format asing', () => {
    for (const bad of ['', 'abc', 'bukan-uuid.token', 'x'.repeat(500)]) {
      expect(parseRefreshToken(bad)).toBeNull();
    }
  });
});

describe('access token', () => {
  it('berisi sub, sid, school, dan masa berlaku 15 menit', async () => {
    const token = await signAccessToken(SECRET, {
      userId: 'user-1',
      sessionId: 'sesi-1',
      schoolId: SCHOOL,
    });

    const { payload } = await jwtVerify(token, new TextEncoder().encode(SECRET));

    expect(payload.sub).toBe('user-1');
    expect(payload.sid).toBe('sesi-1');
    expect(payload.school).toBe(SCHOOL);
    expect(payload.exp! - payload.iat!).toBe(ACCESS_TTL_SECONDS);
  });

  it('ditolak dengan secret lain', async () => {
    const token = await signAccessToken(SECRET, {
      userId: 'user-1',
      sessionId: 'sesi-1',
      schoolId: SCHOOL,
    });

    await expect(
      jwtVerify(token, new TextEncoder().encode('secret-yang-berbeda-dan-panjang-32')),
    ).rejects.toThrow();
  });
});
