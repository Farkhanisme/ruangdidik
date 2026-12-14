// Onboarding keuangan sekolah (akun standar, komponen dana, periode bulan ini).
// Jalankan: pnpm --filter @simos/api exec tsx scripts/finance-setup.ts
import { Pool } from 'pg';
import { appDatabaseUrl, withPlatform, withTenant } from '../src/db.js';
import { setupFinance } from '../src/finance/setup.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // Env boleh disuntik langsung.
}

const ownerUrl = process.env.DATABASE_URL;
const appPassword = process.env.APP_RW_PASSWORD;
if (!ownerUrl || !appPassword) throw new Error('DATABASE_URL / APP_RW_PASSWORD belum diset');

const pool = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
const schoolCode = process.env.IMPORT_SCHOOL ?? 'MTSTIENG';

async function main() {
  const school = await withPlatform(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>('select id from schools where code = $1', [
      schoolCode,
    ]);
    return rows[0];
  });
  if (!school) throw new Error(`Sekolah ${schoolCode} tidak ditemukan`);

  const adminId = await withTenant(pool, school.id, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `select u.id from users u join user_roles r on r.user_id = u.id
        where r.role = 'school_admin' order by u.created_at limit 1`,
    );
    return rows[0]?.id;
  });
  if (!adminId) throw new Error('Admin sekolah tidak ditemukan');

  const result = await setupFinance(pool, school.id, adminId);
  console.log(JSON.stringify({ school: schoolCode, ...result }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
