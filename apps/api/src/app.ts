import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { DomainError } from './errors.js';
import { registerHealth, type HealthDeps } from './health.js';

export function buildApp(deps: HealthDeps): FastifyInstance {
  const app = Fastify({
    logger: true,
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      return typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();
    },
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send({
      error: { code: 'NOT_FOUND', message: 'Rute tidak ditemukan', requestId: request.id },
    }),
  );

  app.setErrorHandler((error, request, reply) => {
    const known = error instanceof DomainError;
    const statusCode = known ? error.statusCode : 500;
    if (statusCode >= 500) request.log.error({ err: error }, 'unhandled error');
    return reply.status(statusCode).send({
      error: {
        code: known ? error.code : 'INTERNAL',
        message: known ? error.message : 'Terjadi kesalahan internal',
        requestId: request.id,
      },
    });
  });

  registerHealth(app, deps);
  return app;
}
