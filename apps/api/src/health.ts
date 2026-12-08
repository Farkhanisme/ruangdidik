import type { FastifyInstance } from 'fastify';

export interface HealthDeps {
  db: { query(sql: string): Promise<unknown> };
  redis: { ping(): Promise<string> };
}

type Check = 'ok' | 'fail';

export function registerHealth(app: FastifyInstance, deps: HealthDeps): void {
  app.get('/health', async (_request, reply) => {
    const [db, redis] = await Promise.allSettled([deps.db.query('select 1'), deps.redis.ping()]);

    const checks: { db: Check; redis: Check } = {
      db: db.status === 'fulfilled' ? 'ok' : 'fail',
      redis: redis.status === 'fulfilled' && redis.value === 'PONG' ? 'ok' : 'fail',
    };
    const healthy = checks.db === 'ok' && checks.redis === 'ok';

    return reply.status(healthy ? 200 : 503).send({
      status: healthy ? 'ok' : 'degraded',
      checks,
    });
  });
}
