import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { clientIp } from '../app.js';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth/guard.js';
import { withTenant } from '../db.js';
import { DomainError } from '../errors.js';
import type { Can } from '../rbac/can.js';
import { encryptDeviceSecret, generateDeviceSecret } from './crypto.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES = ['qr', 'face', 'hybrid'] as const;
const STATUSES = ['active', 'inactive', 'retired'] as const;
const DEVICE_COLUMNS = `id, serial, name, location, mode, status, key_version,
  firmware_version, last_seen_at, created_at, updated_at`;

const params = z.object({ id: z.string().regex(UUID) });

const listQuery = z.object({
  status: z.enum(STATUSES).optional(),
  q: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const createBody = z.object({
  serial: z
    .string()
    .trim()
    .min(3)
    .max(100)
    .regex(/^[A-Za-z0-9._-]+$/, 'Serial hanya boleh huruf, angka, titik, underscore, atau strip'),
  name: z.string().trim().min(1).max(200),
  location: z.string().trim().max(300).optional(),
  mode: z.enum(MODES).default('qr'),
});

const updateBody = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    location: z.string().trim().max(300).nullable().optional(),
    mode: z.enum(MODES).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Tidak ada perubahan' });

const statusBody = z.object({ status: z.enum(STATUSES) });

interface DeviceRow {
  id: string;
  serial: string;
  name: string;
  location: string | null;
  mode: string;
  status: string;
  key_version: number;
  firmware_version: string | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AttendanceDeps {
  pool: Pool;
  secret: string;
  can: Can;
  deviceSecretKey: Buffer;
}

function meta(request: FastifyRequest) {
  const agent = request.headers['user-agent'];
  return {
    ip: clientIp(request),
    userAgent: typeof agent === 'string' ? agent.slice(0, 300) : null,
  };
}

async function authorize(can: Can, request: FastifyRequest, permission: string) {
  const actor = { schoolId: request.auth.schoolId, userId: request.auth.userId };
  if (!(await can(actor, permission))) {
    throw new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini', 403);
  }
  return actor;
}

async function findDevice(client: PoolClient, id: string): Promise<DeviceRow | undefined> {
  const { rows } = await client.query<DeviceRow>(
    `select ${DEVICE_COLUMNS} from attendance_devices where id = $1`,
    [id],
  );
  return rows[0];
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string }).code === '23505';
}

export function registerAttendanceRoutes(app: FastifyInstance, deps: AttendanceDeps): void {
  if (deps.deviceSecretKey.length !== 32) {
    throw new Error('deviceSecretKey harus 32 byte');
  }
  const guard = requireAuth({ pool: deps.pool, secret: deps.secret });

  app.get('/v1/devices', { preHandler: guard }, async (request, reply) => {
    await authorize(deps.can, request, 'device.manage');
    const query = listQuery.safeParse(request.query);
    if (!query.success) {
      throw new DomainError('VALIDATION_ERROR', 'Parameter daftar perangkat tidak valid', 400);
    }
    const { status, q, limit, offset } = query.data;
    const data = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const { rows } = await client.query<DeviceRow>(
        `select ${DEVICE_COLUMNS}
           from attendance_devices
          where ($1::text is null or status::text = $1)
            and (
              $2::text is null
              or serial ilike '%' || $2 || '%'
              or name ilike '%' || $2 || '%'
              or coalesce(location, '') ilike '%' || $2 || '%'
            )
          order by created_at desc
          limit $3 offset $4`,
        [status ?? null, q ?? null, limit, offset],
      );
      return rows;
    });
    return reply.send({ data, meta: { limit, offset, count: data.length } });
  });

  app.post('/v1/devices', { preHandler: guard }, async (request, reply) => {
    const body = createBody.safeParse(request.body);
    if (!body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data perangkat tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'device.manage');
    const input = body.data;
    const deviceId = randomUUID();
    const secret = generateDeviceSecret();
    const ciphertext = encryptDeviceSecret(secret, deps.deviceSecretKey);

    try {
      const created = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
        const { rows } = await client.query<DeviceRow>(
          `insert into attendance_devices
             (id, school_id, serial, name, location, mode, secret_ciphertext, key_version)
           values ($1, $2, $3, $4, $5, $6, $7, 1)
           returning ${DEVICE_COLUMNS}`,
          [
            deviceId,
            request.auth.schoolId,
            input.serial,
            input.name,
            input.location ?? null,
            input.mode,
            ciphertext,
          ],
        );
        await writeAudit(client, {
          schoolId: request.auth.schoolId,
          actorUserId: actor.userId,
          action: 'attendance.device.created',
          entityType: 'attendance_device',
          entityId: deviceId,
          after: {
            serial: input.serial,
            name: input.name,
            location: input.location ?? null,
            mode: input.mode,
            keyVersion: 1,
          },
          ...meta(request),
        });
        return rows[0]!;
      });
      return reply.status(201).send({ data: { ...created, secret } });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DomainError('DEVICE_SERIAL_TAKEN', 'Serial perangkat sudah terdaftar', 409);
      }
      throw error;
    }
  });

  app.patch('/v1/devices/:id', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    const body = updateBody.safeParse(request.body);
    if (!parsed.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Data perangkat tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'device.manage');

    const updated = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const before = await findDevice(client, parsed.data.id);
      if (!before) throw new DomainError('DEVICE_NOT_FOUND', 'Perangkat tidak ditemukan', 404);
      const { rows } = await client.query<DeviceRow>(
        `update attendance_devices
            set name = $1, location = $2, mode = $3
          where id = $4
          returning ${DEVICE_COLUMNS}`,
        [
          body.data.name ?? before.name,
          body.data.location !== undefined ? body.data.location : before.location,
          body.data.mode ?? before.mode,
          parsed.data.id,
        ],
      );
      const after = rows[0]!;
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.device.updated',
        entityType: 'attendance_device',
        entityId: parsed.data.id,
        before: {
          name: before.name,
          location: before.location,
          mode: before.mode,
        },
        after: {
          name: after.name,
          location: after.location,
          mode: after.mode,
        },
        ...meta(request),
      });
      return after;
    });
    return reply.send({ data: updated });
  });

  app.patch('/v1/devices/:id/status', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    const body = statusBody.safeParse(request.body);
    if (!parsed.success || !body.success) {
      throw new DomainError('VALIDATION_ERROR', 'Status perangkat tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'device.manage');

    const updated = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const before = await findDevice(client, parsed.data.id);
      if (!before) throw new DomainError('DEVICE_NOT_FOUND', 'Perangkat tidak ditemukan', 404);
      const { rows } = await client.query<DeviceRow>(
        `update attendance_devices
            set status = $1
          where id = $2
          returning ${DEVICE_COLUMNS}`,
        [body.data.status, parsed.data.id],
      );
      const after = rows[0]!;
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.device.status_changed',
        entityType: 'attendance_device',
        entityId: parsed.data.id,
        before: { status: before.status },
        after: { status: after.status },
        ...meta(request),
      });
      return after;
    });
    return reply.send({ data: updated });
  });

  app.post('/v1/devices/:id/rotate-key', { preHandler: guard }, async (request, reply) => {
    const parsed = params.safeParse(request.params);
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'ID perangkat tidak valid', 400);
    }
    const actor = await authorize(deps.can, request, 'device.manage');
    const secret = generateDeviceSecret();
    const ciphertext = encryptDeviceSecret(secret, deps.deviceSecretKey);

    const updated = await withTenant(deps.pool, request.auth.schoolId, async (client) => {
      const before = await findDevice(client, parsed.data.id);
      if (!before) throw new DomainError('DEVICE_NOT_FOUND', 'Perangkat tidak ditemukan', 404);
      const { rows } = await client.query<DeviceRow>(
        `update attendance_devices
            set secret_ciphertext = $1, key_version = key_version + 1
          where id = $2
          returning ${DEVICE_COLUMNS}`,
        [ciphertext, parsed.data.id],
      );
      const after = rows[0]!;
      await writeAudit(client, {
        schoolId: request.auth.schoolId,
        actorUserId: actor.userId,
        action: 'attendance.device.key_rotated',
        entityType: 'attendance_device',
        entityId: parsed.data.id,
        before: { keyVersion: before.key_version },
        after: { keyVersion: after.key_version },
        ...meta(request),
      });
      return after;
    });
    return reply.send({ data: { ...updated, secret } });
  });
}
