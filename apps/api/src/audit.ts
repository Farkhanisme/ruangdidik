import type { PoolClient } from 'pg';

export interface AuditEntry {
  /** Harus sama dengan konteks tenant; policy menolak nilai yang tidak cocok. */
  schoolId: string | null;
  actorUserId?: string | null;
  /** Format `entity.aksi`, mis. `user.password_reset`. */
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

// Jangan pernah mengirim password, hash, token, atau jawaban ujian ke sini:
// audit_logs append-only, jadi data yang salah tidak bisa dihapus.
export async function writeAudit(client: PoolClient, entry: AuditEntry): Promise<void> {
  const json = (value: unknown) => (value === undefined ? null : JSON.stringify(value));

  await client.query(
    `insert into audit_logs
       (school_id, actor_user_id, action, entity_type, entity_id, before, after, ip, user_agent)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      entry.schoolId,
      entry.actorUserId ?? null,
      entry.action,
      entry.entityType,
      entry.entityId ?? null,
      json(entry.before),
      json(entry.after),
      entry.ip ?? null,
      entry.userAgent ?? null,
    ],
  );
}
