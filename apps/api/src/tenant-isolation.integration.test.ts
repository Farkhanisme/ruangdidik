import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeAudit } from './audit.js';
import { appDatabaseUrl, withTenant } from './db.js';

// `pnpm test:integration` dijalankan dari apps/api; .env ada di root repo.
try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // CI menyuntik env langsung; .env tidak wajib ada.
}

const ownerUrl = process.env.DATABASE_URL;
const appPassword = process.env.APP_RW_PASSWORD;
if (!ownerUrl || !appPassword) throw new Error('DATABASE_URL / APP_RW_PASSWORD belum diisi');

const owner = new Pool({ connectionString: ownerUrl });
const app = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });

const tenantA = randomUUID();
const tenantB = randomUUID();
// Kode sekolah unik per run (8 hex) agar tes ulang tidak bentrok unique index.
const codeA = `A${tenantA.replaceAll('-', '').slice(0, 7)}`;
const codeB = `B${tenantB.replaceAll('-', '').slice(0, 7)}`;
const expiring = "now() + interval '1 hour'";

let userA: string;
let userB: string;

beforeAll(async () => {
  await owner.query(
    'insert into schools (id, code, name, level) values ($1, $2, $3, $4), ($5, $6, $7, $8)',
    [tenantA, codeA, 'Tenant A', 'MTs', tenantB, codeB, 'Tenant B', 'MTs'],
  );

  userA = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name) values ($1, 'admin_a', 'x', 'Admin A') returning id",
      [tenantA],
    )
  ).rows[0].id;
  userB = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name) values ($1, 'admin_b', 'x', 'Admin B') returning id",
      [tenantB],
    )
  ).rows[0].id;

  await owner.query(
    `insert into sessions (school_id, user_id, refresh_token_hash, expires_at)
     values ($1, $2, $3, ${expiring}), ($4, $5, $6, ${expiring})`,
    [tenantA, userA, randomUUID(), tenantB, userB, randomUUID()],
  );
  await owner.query(
    `insert into audit_logs (school_id, actor_user_id, action, entity_type)
     values ($1, $2, 'test.probe', 'test'), ($3, $4, 'test.probe', 'test')`,
    [tenantA, userA, tenantB, userB],
  );
  await owner.query(
    "insert into outbox_events (school_id, type, payload) values ($1, 'test.event', '{}'::jsonb), ($2, 'test.event', '{}'::jsonb)",
    [tenantA, tenantB],
  );
  // Baris platform (school_id NULL): hanya boleh terlihat dengan app.role = platform_admin.
  await owner.query(
    "insert into audit_logs (school_id, action, entity_type) values (null, 'test.platform', 'test')",
  );
});

afterAll(async () => {
  const ids = [[tenantA, tenantB]];
  await owner.query('delete from sessions where school_id = any($1::uuid[])', ids);
  await owner.query('delete from outbox_events where school_id = any($1::uuid[])', ids);
  await owner.query("delete from audit_logs where school_id is null and action = 'test.platform'");
  await owner.query('delete from audit_logs where school_id = any($1::uuid[])', ids);
  await owner.query('delete from users where school_id = any($1::uuid[])', ids);
  await owner.query('delete from schools where id = any($1::uuid[])', ids);
  await owner.end();
  await app.end();
});

describe('isolasi tenant (RLS)', () => {
  it('hanya membaca baris tenant sendiri', async () => {
    const rows = await withTenant(app, tenantA, async (client) => {
      const users = await client.query('select username from users order by username');
      const schools = await client.query('select code from schools');
      return { users: users.rows, schools: schools.rows };
    });

    expect(rows.users).toEqual([{ username: 'admin_a' }]);
    expect(rows.schools).toEqual([{ code: codeA }]);
  });

  it('hanya membaca sesi, audit, dan outbox tenant sendiri', async () => {
    const rows = await withTenant(app, tenantA, async (client) => {
      const sessions = await client.query('select user_id from sessions');
      const audit = await client.query('select actor_user_id from audit_logs');
      const outbox = await client.query('select type from outbox_events');
      return { sessions, audit, outbox };
    });

    expect(rows.sessions.rows).toEqual([{ user_id: userA }]);
    expect(rows.audit.rows).toEqual([{ actor_user_id: userA }]);
    expect(rows.outbox.rows).toEqual([{ type: 'test.event' }]);
  });

  it('menolak menulis baris tenant lain', async () => {
    const write = withTenant(app, tenantA, (client) =>
      client.query(
        "insert into users (school_id, username, password_hash, full_name) values ($1, 'penyusup', 'x', 'Penyusup')",
        [tenantB],
      ),
    );

    await expect(write).rejects.toThrow(/row-level security/i);
  });

  it('menolak menulis sesi atau outbox untuk tenant lain', async () => {
    await expect(
      withTenant(app, tenantA, (client) =>
        client.query(
          `insert into sessions (school_id, user_id, refresh_token_hash, expires_at)
           values ($1, $2, $3, ${expiring})`,
          [tenantB, userB, randomUUID()],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);

    await expect(
      withTenant(app, tenantA, (client) =>
        client.query(
          "insert into outbox_events (school_id, type, payload) values ($1, 'x', '{}')",
          [tenantB],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it('menolak membaca baris tenant lain lewat school_id eksplisit', async () => {
    const read = withTenant(app, tenantA, (client) =>
      client.query('select id from users where school_id = $1', [tenantB]),
    );

    expect((await read).rowCount).toBe(0);
  });

  it('audit log tidak bisa diubah atau dihapus runtime', async () => {
    await expect(
      withTenant(app, tenantA, (client) => client.query("update audit_logs set action = 'diubah'")),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      withTenant(app, tenantA, (client) => client.query('delete from audit_logs')),
    ).rejects.toThrow(/permission denied/i);
  });

  it('writeAudit menulis ke tenant dari konteks', async () => {
    await withTenant(app, tenantA, (client) =>
      writeAudit(client, {
        schoolId: tenantA,
        actorUserId: userA,
        action: 'test.write_audit',
        entityType: 'test',
        after: { ok: true },
      }),
    );

    const rows = await withTenant(app, tenantA, (client) =>
      client.query("select action, after from audit_logs where action = 'test.write_audit'"),
    );

    expect(rows.rows).toEqual([{ action: 'test.write_audit', after: { ok: true } }]);
  });

  it('writeAudit menolak school_id yang tidak cocok dengan konteks', async () => {
    const write = withTenant(app, tenantA, (client) =>
      writeAudit(client, {
        schoolId: tenantB,
        action: 'test.salah_tenant',
        entityType: 'test',
      }),
    );

    await expect(write).rejects.toThrow(/row-level security/i);
  });

  it('tidak melihat apa pun tanpa konteks tenant', async () => {
    const users = await app.query('select id from users');
    const schools = await app.query('select id from schools');
    const sessions = await app.query('select id from sessions');
    const audit = await app.query('select id from audit_logs');

    expect(users.rowCount).toBe(0);
    expect(schools.rowCount).toBe(0);
    expect(sessions.rowCount).toBe(0);
    expect(audit.rowCount).toBe(0);
  });

  it('policy platform hanya melihat baris school_id NULL', async () => {
    const client = await app.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.role', 'platform_admin', true)");
      const rows = await client.query('select action from audit_logs');
      await client.query('commit');

      expect(rows.rows).toEqual([{ action: 'test.platform' }]);
    } finally {
      client.release();
    }
  });
});
