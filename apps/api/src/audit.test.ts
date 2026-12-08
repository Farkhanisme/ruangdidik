import type { PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import { writeAudit } from './audit.js';

function recorder(): { client: PoolClient; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const client = {
    query: async (_sql: string, params: unknown[]) => {
      calls.push(params);
      return { rows: [] };
    },
  } as unknown as PoolClient;
  return { client, calls };
}

describe('writeAudit', () => {
  it('mengisi kolom opsional dengan NULL, bukan undefined', async () => {
    const { client, calls } = recorder();

    await writeAudit(client, { schoolId: 's-1', action: 'user.login', entityType: 'user' });

    expect(calls[0]).toEqual(['s-1', null, 'user.login', 'user', null, null, null, null, null]);
  });

  it('menyimpan before/after sebagai JSON', async () => {
    const { client, calls } = recorder();

    await writeAudit(client, {
      schoolId: 's-1',
      actorUserId: 'u-1',
      action: 'user.password_reset',
      entityType: 'user',
      entityId: 'u-2',
      before: { status: 'active' },
      after: { status: 'locked' },
      ip: '10.0.0.1',
    });

    expect(calls[0]).toEqual([
      's-1',
      'u-1',
      'user.password_reset',
      'user',
      'u-2',
      '{"status":"active"}',
      '{"status":"locked"}',
      '10.0.0.1',
      null,
    ]);
  });
});
