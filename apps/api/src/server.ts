import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { buildApp } from './app.js';
import { registerAuthRoutes } from './auth/routes.js';
import { env } from './config.js';
import { appDatabaseUrl } from './db.js';
import { registerPlatformRoutes } from './platform/routes.js';

const db = new Pool({
  connectionString: appDatabaseUrl(env.DATABASE_URL, env.APP_RW_PASSWORD),
  max: 20,
});
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });

const app = buildApp({ db, redis });
registerAuthRoutes(app, { pool: db, redis, secret: env.AUTH_SECRET });
registerPlatformRoutes(app, { pool: db, secret: env.AUTH_SECRET });

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await db.end();
  redis.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: env.HOST, port: env.PORT });
