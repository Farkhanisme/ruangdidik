import { SignJWT, jwtVerify } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_TTL_SECONDS,
  createRefreshToken,
  parseRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from './tokens.js';

const SCHOOL = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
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

  it('memakai prefix platform untuk sesi tanpa school_id', () => {
    const { token, hash } = createRefreshToken(null);

    expect(token.startsWith('platform.')).toBe(true);
    expect(parseRefreshToken(token)).toEqual({ schoolId: null, hash });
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

describe('verifyAccessToken', () => {
  const key = new TextEncoder().encode(SECRET);

  it('mengembalikan klaim token yang sah', async () => {
    const token = await signAccessToken(SECRET, {
      userId: 'user-1',
      sessionId: SESSION,
      schoolId: SCHOOL,
    });

    expect(await verifyAccessToken(SECRET, token)).toEqual({
      userId: 'user-1',
      sessionId: SESSION,
      schoolId: SCHOOL,
    });
  });

  it('menolak secret lain dan token kedaluwarsa', async () => {
    const token = await signAccessToken(SECRET, {
      userId: 'user-1',
      sessionId: SESSION,
      schoolId: SCHOOL,
    });
    const expired = await new SignJWT({ sid: SESSION, school: SCHOOL })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(key);

    expect(await verifyAccessToken('secret-yang-berbeda-dan-panjang-32', token)).toBeNull();
    expect(await verifyAccessToken(SECRET, expired)).toBeNull();
  });

  it('mengembalikan school_id null untuk token platform', async () => {
    const token = await signAccessToken(SECRET, {
      userId: 'user-1',
      sessionId: SESSION,
      schoolId: null,
    });

    expect(await verifyAccessToken(SECRET, token)).toEqual({
      userId: 'user-1',
      sessionId: SESSION,
      schoolId: null,
    });
  });

  it('menolak klaim yang hilang atau school_id bukan uuid', async () => {
    const noSid = await new SignJWT({ school: SCHOOL })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setExpirationTime('5m')
      .sign(key);
    const badSchool = await new SignJWT({ sid: SESSION, school: 'bukan-uuid' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setExpirationTime('5m')
      .sign(key);

    expect(await verifyAccessToken(SECRET, noSid)).toBeNull();
    expect(await verifyAccessToken(SECRET, badSchool)).toBeNull();
  });
});
