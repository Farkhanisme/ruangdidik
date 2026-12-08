import { describe, expect, it } from 'vitest';
import { withinLimit } from './rate-limit.js';

function fakeRedis() {
  const counters = new Map<string, number>();
  const expires: Array<[string, number]> = [];
  return {
    expires,
    async incr(key: string) {
      const next = (counters.get(key) ?? 0) + 1;
      counters.set(key, next);
      return next;
    },
    async expire(key: string, seconds: number) {
      expires.push([key, seconds]);
      return 1;
    },
  };
}

describe('withinLimit', () => {
  it('mengizinkan sampai batas lalu menolak', async () => {
    const redis = fakeRedis();

    expect(await withinLimit(redis, 'k', 2, 60)).toBe(true);
    expect(await withinLimit(redis, 'k', 2, 60)).toBe(true);
    expect(await withinLimit(redis, 'k', 2, 60)).toBe(false);
  });

  it('memasang TTL hanya pada hitungan pertama', async () => {
    const redis = fakeRedis();

    await withinLimit(redis, 'k', 5, 60);
    await withinLimit(redis, 'k', 5, 60);

    expect(redis.expires).toHaveLength(1);
    expect(redis.expires[0]).toEqual(['k', 60]);
  });

  it('kunci berbeda punya hitungan sendiri', async () => {
    const redis = fakeRedis();

    expect(await withinLimit(redis, 'a', 1, 60)).toBe(true);
    expect(await withinLimit(redis, 'b', 1, 60)).toBe(true);
    expect(await withinLimit(redis, 'a', 1, 60)).toBe(false);
  });
});
