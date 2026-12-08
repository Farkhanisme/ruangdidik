export interface Counter {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
}

/**
 * Fixed window per kunci. Redis yang mati membuat login gagal (fail closed),
 * bukan membuka jalan brute force.
 */
export async function withinLimit(
  redis: Counter,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, windowSeconds);
  return count <= limit;
}
