import type { Pool, PoolClient } from 'pg';

/**
 * Runtime API memakai role `app_rw` (tanpa BYPASSRLS) agar RLS berlaku.
 * Migrasi tetap memakai `DATABASE_URL` milik owner, jadi kredensial app_rw
 * diturunkan dari URL yang sama — host/port/database ikut konteks (host vs compose).
 */
export function appDatabaseUrl(ownerUrl: string, password: string): string {
  const url = new URL(ownerUrl);
  url.username = 'app_rw';
  url.password = password;
  return url.toString();
}

/**
 * Satu transaksi per konteks tenant. `set_config(..., true)` bersifat LOCAL,
 * jadi school_id hilang saat commit/rollback dan koneksi kembali ke pool bersih.
 */ export async function withTenant<T>(
  pool: Pool,
  schoolId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.school_id', $1, true)", [schoolId]);
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Konteks platform: `app.role` membuka tabel `schools` serta baris users/sessions/audit
 * dengan school_id NULL. `schoolId` opsional membuka baris satu sekolah saja (mis. cabut
 * sesi saat penangguhan), tanpa memberi akses ke sekolah lain.
 */
export async function withPlatform<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
  schoolId?: string,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.role', 'platform_admin', true)");
    if (schoolId) {
      await client.query("select set_config('app.school_id', $1, true)", [schoolId]);
    }
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Login terjadi sebelum konteks tenant ada, jadi `schools` tidak bisa dibaca lewat RLS.
 * Fungsi SECURITY DEFINER `auth_school_by_code` hanya mengembalikan id sekolah aktif.
 */
export async function resolveSchoolId(pool: Pool, code: string): Promise<string | null> {
  const { rows } = await pool.query<{ id: string | null }>('select auth_school_by_code($1) as id', [
    code,
  ]);
  return rows[0]?.id ?? null;
}

/**
 * Batch IoT terjadi sebelum konteks tenant ada. Fungsi SECURITY DEFINER
 * hanya memetakan serial perangkat ke school_id; detail perangkat tetap
 * dibaca lewat withTenant sehingga RLS berlaku.
 */
export async function resolveAttendanceSchoolId(
  pool: Pool,
  serial: string,
): Promise<string | null> {
  const { rows } = await pool.query<{ id: string | null }>(
    'select attendance_school_by_device($1) as id',
    [serial],
  );
  return rows[0]?.id ?? null;
}
