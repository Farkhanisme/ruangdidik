import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';

const MAX_BYTES = 2 * 1024 * 1024;

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export interface MediaDeps {
  pool: Pool;
  secret: string;
  can: Can;
  mediaRoot: string;
}

function meta(request: FastifyRequest) {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

/** Magic bytes, bukan hanya header Content-Type yang dikirim klien. */
function matchesSignature(mime: string, body: Buffer): boolean {
  if (mime === 'image/png') {
    return body
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mime === 'image/jpeg') {
    return body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return body.subarray(0, 4).toString() === 'RIFF' && body.subarray(8, 12).toString() === 'WEBP';
  }
  return false;
}

async function authorize(can: Can, request: FastifyRequest, permission: string) {
  const actor = { schoolId: request.auth.schoolId, userId: request.auth.userId };
  if (!(await can(actor, permission))) {
    throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
  }
  return actor;
}

export function registerMediaRoutes(app: FastifyInstance, deps: MediaDeps): void {
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  for (const mime of Object.keys(MIME_EXT)) {
    app.addContentTypeParser(
      mime,
      { parseAs: 'buffer', bodyLimit: MAX_BYTES + 1 },
      (_request, body, done) => done(null, body),
    );
  }

  app.post('/v1/media', { preHandler: guard, bodyLimit: MAX_BYTES + 1 }, async (request, reply) => {
    const actor = await authorize(deps.can, request, 'media.upload');
    const mime = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const ext = MIME_EXT[mime];
    if (!ext) {
      throw new DomainError(
        'UNSUPPORTED_MEDIA_TYPE',
        'Hanya PNG, JPEG, atau WebP yang didukung',
        415,
      );
    }

    const body = request.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new DomainError('EMPTY_FILE', 'Berkas kosong', 400);
    }
    if (body.length > MAX_BYTES) {
      throw new DomainError('FILE_TOO_LARGE', 'Maksimal 2 MB', 413);
    }
    if (!matchesSignature(mime, body)) {
      throw new DomainError('MEDIA_TYPE_MISMATCH', 'Isi berkas tidak cocok dengan tipenya', 400);
    }

    const key = `${request.auth.schoolId}/${randomUUID()}.${ext}`;
    const target = join(deps.mediaRoot, key);
    await mkdir(join(deps.mediaRoot, request.auth.schoolId), { recursive: true });
    await writeFile(target, body);

    const sha256 = createHash('sha256').update(body).digest('hex');
    const media = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `insert into media_files (school_id, storage_key, mime, size_bytes, sha256, uploaded_by)
           values ($1, $2, $3, $4, $5, $6) returning id`,
        [request.auth.schoolId, key, mime, body.length, sha256, actor.userId],
      );
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'media.uploaded',
        entityType: 'media',
        entityId: rows[0]!.id,
        after: { mime, size: body.length },
        ...meta(request),
      });
      return rows[0]!;
    });

    return reply.status(201).send({
      data: { id: media.id, url: `/media/${key}`, mime, size: body.length },
    });
  });
}
