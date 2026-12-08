import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

beforeAll(async () => {
  await owner.query(
    'insert into schools (id, code, name, level) values ($1, $2, $3, $4), ($5, $6, $7, $8)',
    [tenantA, codeA, 'Tenant A', 'MTs', tenantB, codeB, 'Tenant B', 'MTs'],
  );
  await owner.query(
    "insert into users (school_id, username, password_hash, full_name) values ($1, 'admin_a', 'x', 'Admin A'), ($2, 'admin_b', 'x', 'Admin B')",
    [tenantA, tenantB],
  );
});

afterAll(async () => {
  await owner.query('delete from users where school_id = any($1::uuid[])', [[tenantA, tenantB]]);
  await owner.query('delete from schools where id = any($1::uuid[])', [[tenantA, tenantB]]);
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

  it('menolak menulis baris tenant lain', async () => {
    const write = withTenant(app, tenantA, (client) =>
      client.query(
        "insert into users (school_id, username, password_hash, full_name) values ($1, 'penyusup', 'x', 'Penyusup')",
        [tenantB],
      ),
    );

    await expect(write).rejects.toThrow(/row-level security/i);
  });

  it('menolak membaca baris tenant lain lewat school_id eksplisit', async () => {
    const read = withTenant(app, tenantA, (client) =>
      client.query('select id from users where school_id = $1', [tenantB]),
    );

    expect((await read).rowCount).toBe(0);
  });

  it('tidak melihat apa pun tanpa konteks tenant', async () => {
    const users = await app.query('select id from users');
    const schools = await app.query('select id from schools');

    expect(users.rowCount).toBe(0);
    expect(schools.rowCount).toBe(0);
  });
});
