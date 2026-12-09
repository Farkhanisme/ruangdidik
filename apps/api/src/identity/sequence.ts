import type { PoolClient } from 'pg';
import { ROLE_KEYS, type CredentialRole } from './credentials.js';

/** Nomor urut atomik per sekolah+peran; bolong boleh, duplikat tidak. */
export async function nextSequence(
  client: PoolClient,
  schoolId: string,
  role: CredentialRole,
): Promise<number> {
  const { rows } = await client.query<{ last_value: string }>(
    `insert into credential_sequences (school_id, role_key, last_value)
     values ($1, $2, 1)
     on conflict (school_id, role_key) do update
       set last_value = credential_sequences.last_value + 1, updated_at = now()
     returning last_value`,
    [schoolId, ROLE_KEYS[role]],
  );
  return Number(rows[0]!.last_value);
}

/** Lima urutan kredensial per sekolah baru (docs/04 F.1). */
export async function initSequences(client: PoolClient, schoolId: string): Promise<void> {
  await client.query(
    `insert into credential_sequences (school_id, role_key, last_value)
     select $1, key, 0 from unnest(array['ADM', 'KEP', 'GRU', 'SIS', 'WAL']) as key
     on conflict (school_id, role_key) do nothing`,
    [schoolId],
  );
}
