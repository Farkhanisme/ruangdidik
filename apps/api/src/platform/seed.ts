import { readFile, stat } from 'node:fs/promises';
import { Pool } from 'pg';
import { hashPassword } from '../auth/password.js';
import { appDatabaseUrl, withPlatform } from '../db.js';

// Bootstrap sekali jalan sebagai app_rw dengan konteks platform (tanpa owner).
try {
  process.loadEnvFile(new URL('../../../../.env', import.meta.url));
} catch {
  // Env boleh disuntik langsung (mis. dari unit systemd).
}

const url = process.env.DATABASE_URL;
const appPassword = process.env.APP_RW_PASSWORD;
const username = process.env.PLATFORM_ADMIN_USERNAME;
const passwordFile = process.env.PLATFORM_ADMIN_PASSWORD_FILE;
const fullName = process.env.PLATFORM_ADMIN_NAME ?? 'Admin Platform';

if (!url || !appPassword || !username || !passwordFile) {
  console.error(
    'Isi DATABASE_URL, APP_RW_PASSWORD, PLATFORM_ADMIN_USERNAME, dan PLATFORM_ADMIN_PASSWORD_FILE.',
  );
  process.exit(1);
}

/** File password sekali pakai; tolak permission yang bisa dibaca user lain. */
async function readPassword(path: string): Promise<string> {
  const info = await stat(path);
  if ((info.mode & 0o077) !== 0) {
    throw new Error('Permission file password terlalu terbuka; jalankan chmod 600 dulu.');
  }
  return (await readFile(path, 'utf8')).replace(/\r?\n$/, '');
}

const password = await readPassword(passwordFile).catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
if (password.length < 12) {
  console.error('Password platform minimal 12 karakter.');
  process.exit(1);
}

const pool = new Pool({ connectionString: appDatabaseUrl(url, appPassword) });
const hash = await hashPassword(password);
const { rows } = await withPlatform(pool, (client) =>
  client.query<{ id: string }>(
    `insert into users (school_id, username, password_hash, full_name)
     values (null, $1, $2, $3)
     on conflict (username) where school_id is null
     do update set password_hash = excluded.password_hash, full_name = excluded.full_name
     returning id`,
    [username, hash, fullName],
  ),
);

console.log(`Platform admin siap: ${username} (${rows[0]!.id})`);
console.log(`Hapus file password sekarang: ${passwordFile}`);
await pool.end();
