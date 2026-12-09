import type { FastifyRequest } from 'fastify';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { cloudflareAccess, requirePlatformAccess } from './access.js';

const TEAM = 'https://tim.cloudflareaccess.com';
const AUD = 'aud-platform-uji';
const CONFIG = { teamDomain: TEAM, audience: AUD };

interface Claims {
  issuer?: string;
  audience?: string;
  expired?: boolean;
}

let verify: ReturnType<typeof cloudflareAccess>;
let localJwks: ReturnType<typeof createLocalJWKSet>;
let sign: (claims?: Claims) => Promise<string>;

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'uji';
  jwk.alg = 'RS256';

  localJwks = createLocalJWKSet({ keys: [jwk] });
  verify = cloudflareAccess(CONFIG, localJwks);
  sign = (claims = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const token = new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'uji' })
      .setIssuer(claims.issuer ?? TEAM)
      .setAudience(claims.audience ?? AUD)
      .setIssuedAt(claims.expired ? now - 7200 : now)
      .setExpirationTime(claims.expired ? now - 3600 : now + 300);
    return token.sign(privateKey);
  };
});

describe('cloudflareAccess', () => {
  it('menerima JWT Access yang sah dan menormalkan trailing slash', async () => {
    const token = await sign();
    const trailing = cloudflareAccess({ teamDomain: `${TEAM}/`, audience: AUD }, localJwks);

    expect(await verify(token)).toBe(true);
    expect(await trailing(token)).toBe(true);
  });

  it('menolak audience, issuer, token kedaluwarsa, dan sampah', async () => {
    expect(await verify(await sign({ audience: 'lain' }))).toBe(false);
    expect(await verify(await sign({ issuer: 'https://lain.cloudflareaccess.com' }))).toBe(false);
    expect(await verify(await sign({ expired: true }))).toBe(false);
    expect(await verify('bukan.jwt.sah')).toBe(false);
  });
});

describe('requirePlatformAccess', () => {
  const request = (headers: Record<string, string | string[] | undefined>) =>
    ({ headers }) as unknown as FastifyRequest;

  it('menolak request tanpa header Access', async () => {
    const guard = requirePlatformAccess(verify);

    await expect(guard(request({}))).rejects.toMatchObject({
      code: 'ACCESS_DENIED',
      statusCode: 403,
    });
  });

  it('meloloskan header Access yang sah', async () => {
    const guard = requirePlatformAccess(verify);

    await expect(
      guard(request({ 'cf-access-jwt-assertion': await sign() })),
    ).resolves.toBeUndefined();
  });
});
