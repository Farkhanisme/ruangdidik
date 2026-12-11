import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { DomainError } from './errors.js';
import { registerHealth, type HealthDeps } from './health.js';
import { isInternal, metrics } from './metrics.js';

/**
 * Cloudflare menimpa `CF-Connecting-IP` di edge, jadi nilainya adalah IP klien asli.
 * Caddy 2.7+ membuang X-Forwarded-For dari peer yang tidak tepercaya, sehingga
 * rantai XFF berhenti di IP Docker.
 */
export function clientIp(request: {
  headers: Record<string, string | string[] | undefined>;
  ip: string;
}): string {
  const forwarded = request.headers['cf-connecting-ip'];
  return typeof forwarded === 'string' && forwarded.length > 0 ? forwarded : request.ip;
}

export function buildApp(deps: HealthDeps): FastifyInstance {
  const app = Fastify({
    logger: {
      // Serializer bawaan mencatat alamat socket (IP Docker), bukan IP klien.
      serializers: {
        req: (request) => ({
          method: request.method,
          url: request.url,
          ip: clientIp(request),
          requestId: request.id,
        }),
      },
    },
    // Origin hanya terjangkau lewat loopback + tunnel, jadi hop Caddy/cloudflared tepercaya.
    trustProxy: true,
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      return typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();
    },
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  app.addHook('onResponse', async (_request, reply) => {
    metrics.observe(reply.statusCode, reply.elapsedTime);
  });

  // Hanya loopback: dibaca timer systemd di host, tidak lewat Caddy/Cloudflare.
  app.get('/metrics', async (request, reply) => {
    if (!isInternal(request.ip)) {
      return reply
        .status(403)
        .send({ error: { code: 'FORBIDDEN', message: 'Hanya jaringan internal' } });
    }
    reply.header('cache-control', 'no-store');
    return reply.send(metrics.snapshot());
  });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send({
      error: { code: 'NOT_FOUND', message: 'Rute tidak ditemukan', requestId: request.id },
    }),
  );

  app.setErrorHandler((error, request, reply) => {
    const known = error instanceof DomainError;
    // Error 4xx bawaan Fastify (body terlalu besar, content-type salah) tetap
    // diteruskan statusnya; hanya 5xx/unknown yang disamarkan.
    const fastifyError = error as { statusCode?: number; code?: string; message?: string };
    const fastifyStatus =
      typeof fastifyError.statusCode === 'number' &&
      fastifyError.statusCode >= 400 &&
      fastifyError.statusCode < 500
        ? fastifyError.statusCode
        : 500;
    const statusCode = known ? error.statusCode : fastifyStatus;
    if (statusCode >= 500) request.log.error({ err: error }, 'unhandled error');
    return reply.status(statusCode).send({
      error: {
        code: known
          ? error.code
          : statusCode >= 500
            ? 'INTERNAL'
            : (fastifyError.code ?? 'BAD_REQUEST'),
        message:
          known || statusCode >= 500
            ? known
              ? error.message
              : 'Terjadi kesalahan internal'
            : 'Permintaan tidak valid',
        requestId: request.id,
      },
    });
  });

  registerHealth(app, deps);
  return app;
}
