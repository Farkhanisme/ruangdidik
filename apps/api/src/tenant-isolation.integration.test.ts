import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeAudit } from './audit.js';
import { appDatabaseUrl, withPlatform, withTenant } from './db.js';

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
// Katalog global dipakai bersama tes lain: beri akhiran unik per run.
const SUFFIX = tenantA.slice(0, 8);
const PERMISSION = `finance.expense.${SUFFIX}`;
const SUB_ROLE = `bendahara_${SUFFIX}`;
// Kode sekolah unik per run (8 hex) agar tes ulang tidak bentrok unique index.
const codeA = `A${tenantA.replaceAll('-', '').slice(0, 7)}`;
const codeB = `B${tenantB.replaceAll('-', '').slice(0, 7)}`;
const expiring = "now() + interval '1 hour'";

let userA: string;
let userB: string;
let subRoleId: string;

beforeAll(async () => {
  await owner.query(
    'insert into schools (id, code, name, level) values ($1, $2, $3, $4), ($5, $6, $7, $8)',
    [tenantA, codeA, 'Tenant A', 'MTs', tenantB, codeB, 'Tenant B', 'MTs'],
  );

  userA = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'admin_a', 'x', 'Admin A', false) returning id",
      [tenantA],
    )
  ).rows[0].id;
  userB = (
    await owner.query(
      "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'admin_b', 'x', 'Admin B', false) returning id",
      [tenantB],
    )
  ).rows[0].id;

  const studentA = (
    await owner.query(
      "insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, 'Siswa A', $3) returning id",
      [tenantA, userA, `qr-a-${SUFFIX}`],
    )
  ).rows[0].id;
  const studentB = (
    await owner.query(
      "insert into students (school_id, user_id, full_name, qr_token) values ($1, $2, 'Siswa B', $3) returning id",
      [tenantB, userB, `qr-b-${SUFFIX}`],
    )
  ).rows[0].id;
  await owner.query(
    `insert into attendance_devices (school_id, serial, name, secret_ciphertext)
     values ($1, $2, 'Gerbang A', 'x'), ($3, $4, 'Gerbang B', 'y')`,
    [tenantA, `dev-a-${SUFFIX}`, tenantB, `dev-b-${SUFFIX}`],
  );
  await owner.query(
    `insert into attendance_daily (school_id, student_id, attendance_date, status, source)
     values ($1, $2, '2027-01-04', 'present', 'qr'), ($3, $4, '2027-01-04', 'present', 'qr')`,
    [tenantA, studentA, tenantB, studentB],
  );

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
  // Bersihkan sisa run yang gagal agar assertion tidak mewarisi baris lama.
  await owner.query("delete from audit_logs where school_id is null and action = 'test.platform'");
  await owner.query(
    "insert into audit_logs (school_id, action, entity_type) values (null, 'test.platform', 'test')",
  );

  // Sub-role kustom milik tenant A.
  subRoleId = (
    await owner.query(
      `insert into sub_roles (school_id, code, name) values ($1, $2, 'Bendahara') returning id`,
      [tenantA, SUB_ROLE],
    )
  ).rows[0].id;
  await owner.query(
    `insert into permissions (code, module) values ('${PERMISSION}', 'finance') on conflict do nothing`,
  );
});

afterAll(async () => {
  const ids = [[tenantA, tenantB]];
  await owner.query('delete from attendance_corrections where school_id = any($1::uuid[])', ids);
  await owner.query('delete from attendance_events where school_id = any($1::uuid[])', ids);
  await owner.query('delete from attendance_daily where school_id = any($1::uuid[])', ids);
  await owner.query('delete from attendance_devices where school_id = any($1::uuid[])', ids);
  await owner.query('delete from attendance_settings where school_id = any($1::uuid[])', ids);
  await owner.query('delete from biometric_consents where school_id = any($1::uuid[])', ids);
  await owner.query('delete from students where school_id = any($1::uuid[])', ids);
  await owner.query('delete from credential_issuances where school_id = any($1::uuid[])', ids);
  await owner.query('delete from credential_sequences where school_id = any($1::uuid[])', ids);
  await owner.query('delete from assignments where school_id = any($1::uuid[])', ids);
  await owner.query('delete from user_sub_roles where school_id = any($1::uuid[])', ids);
  await owner.query(
    'delete from user_sub_roles where sub_role_id in (select id from sub_roles where code = $1)',
    [SUB_ROLE],
  );
  await owner.query('delete from user_roles where school_id = any($1::uuid[])', ids);
  // Sisa dari run yang gagal sebelumnya bisa masih mereferensikan katalog global.
  await owner.query('delete from assignments where permission_code = $1', [PERMISSION]);
  await owner.query('delete from sub_role_permissions where permission_code = $1', [PERMISSION]);
  await owner.query('delete from sub_roles where school_id = $1 and code = $2', [
    tenantA,
    SUB_ROLE,
  ]);
  await owner.query('delete from permissions where code = $1', [PERMISSION]);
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
        "insert into users (school_id, username, password_hash, full_name, must_change_password) values ($1, 'penyusup', 'x', 'Penyusup', false)",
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

  it('absensi hanya terlihat per tenant dan menolak tulis lintas tenant', async () => {
    const rows = await withTenant(app, tenantA, async (client) => {
      const devices = await client.query('select name from attendance_devices');
      const daily = await client.query('select status from attendance_daily');
      return { devices: devices.rows, daily: daily.rows };
    });
    expect(rows.devices).toEqual([{ name: 'Gerbang A' }]);
    expect(rows.daily).toEqual([{ status: 'present' }]);

    await expect(
      withTenant(app, tenantA, (client) =>
        client.query(
          "insert into attendance_devices (school_id, serial, name, secret_ciphertext) values ($1, $2, 'X', 'z')",
          [tenantB, `dev-x-${SUFFIX}`],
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
      const rows = await client.query(
        "select action from audit_logs where action = 'test.platform'",
      );
      await client.query('commit');

      expect(rows.rows).toEqual([{ action: 'test.platform' }]);
    } finally {
      client.release();
    }
  });
});

describe('identitas & RBAC (RLS)', () => {
  it('menyimpan identitas tenant sendiri dan tidak melihat milik tenant lain', async () => {
    await withTenant(app, tenantA, async (client) => {
      await client.query(
        "insert into user_roles (school_id, user_id, role) values ($1, $2, 'school_admin')",
        [tenantA, userA],
      );
      await client.query(
        `insert into user_sub_roles (school_id, user_id, sub_role_id) values ($1, $2, $3)`,
        [tenantA, userA, subRoleId],
      );
      await client.query(
        `insert into assignments (school_id, user_id, permission_code, resource_type)
         values ($1, $2, $3, 'school')`,
        [tenantA, userA, PERMISSION],
      );
      await client.query(
        "insert into credential_sequences (school_id, role_key, last_value) values ($1, 'ADM', 1)",
        [tenantA],
      );
      await client.query(
        `insert into credential_issuances (school_id, user_id, role, username)
         values ($1, $2, 'school_admin', 'a-adm-00001')`,
        [tenantA, userA],
      );
    });

    const count = (
      client: { query: (sql: string) => Promise<{ rowCount: number | null }> },
      sql: string,
    ) => client.query(sql).then((result) => result.rowCount);

    const own = await withTenant(app, tenantA, async (client) => ({
      roles: await count(client, 'select id from user_roles'),
      subRoles: await count(client, 'select id from user_sub_roles'),
      assignments: await count(client, 'select id from assignments'),
      sequences: await count(client, 'select school_id from credential_sequences'),
      issuances: await count(client, 'select id from credential_issuances'),
    }));
    expect(own).toEqual({ roles: 1, subRoles: 1, assignments: 1, sequences: 1, issuances: 1 });

    const other = await withTenant(app, tenantB, async (client) => ({
      roles: await count(client, 'select id from user_roles'),
      assignments: await count(client, 'select id from assignments'),
      issuances: await count(client, 'select id from credential_issuances'),
    }));
    expect(other).toEqual({ roles: 0, assignments: 0, issuances: 0 });
  });

  it('menolak menulis identitas untuk tenant lain', async () => {
    await expect(
      withTenant(app, tenantA, (client) =>
        client.query(
          "insert into user_roles (school_id, user_id, role) values ($1, $2, 'student')",
          [tenantB, userB],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);

    await expect(
      withTenant(app, tenantA, (client) =>
        client.query("insert into credential_sequences (school_id, role_key) values ($1, 'SIS')", [
          tenantB,
        ]),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it('tidak membuka identitas lewat konteks platform atau tanpa konteks', async () => {
    const platform = await withPlatform(app, async (client) => ({
      roles: (await client.query('select id from user_roles')).rowCount,
      assignments: (await client.query('select id from assignments')).rowCount,
      issuances: (await client.query('select id from credential_issuances')).rowCount,
    }));
    expect(platform).toEqual({ roles: 0, assignments: 0, issuances: 0 });

    expect((await app.query('select id from user_roles')).rowCount).toBe(0);
    expect((await app.query('select id from assignments')).rowCount).toBe(0);
  });

  it('menjaga cakupan role: platform_admin tanpa sekolah, peran lain wajib ber-tenant', async () => {
    await expect(
      owner.query(
        "insert into user_roles (school_id, user_id, role) values ($1, $2, 'platform_admin')",
        [tenantA, userA],
      ),
    ).rejects.toThrow(/ck_user_roles_scope/);

    await expect(
      owner.query(
        "insert into user_roles (school_id, user_id, role) values (null, $1, 'school_admin')",
        [userA],
      ),
    ).rejects.toThrow(/ck_user_roles_scope/);
  });

  it('katalog referensi bisa dibaca tetapi tidak bisa diubah runtime', async () => {
    const readable = await withTenant(app, tenantA, (client) =>
      client.query('select code from permissions where code = $1', [PERMISSION]),
    );
    expect(readable.rowCount).toBe(1);

    await expect(
      withTenant(app, tenantA, (client) =>
        client.query("insert into permissions (code, module) values ('uji.x', 'uji')"),
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});
