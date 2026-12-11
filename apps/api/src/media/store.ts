import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { withTenant } from '../db.js';

/** Batas sama dengan unggahan manual (docs/04); gambar lebih besar dilewati. */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export interface StoredImage {
  id: string;
  url: string;
}

/** Simpan gambar dari impor dokumen ke media tenant; null = format/ukuran ditolak. */
export async function storeImage(
  pool: Pool,
  schoolId: string,
  uploaderId: string,
  mediaRoot: string,
  buffer: Buffer,
  mime: string,
): Promise<StoredImage | null> {
  const ext = EXT[mime];
  if (!ext || buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) return null;

  const key = `${schoolId}/${randomUUID()}.${ext}`;
  await mkdir(join(mediaRoot, schoolId), { recursive: true });
  await writeFile(join(mediaRoot, key), buffer);

  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const media = await withTenant(pool, schoolId, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into media_files (school_id, storage_key, mime, size_bytes, sha256, uploaded_by)
         values ($1, $2, $3, $4, $5, $6) returning id`,
      [schoolId, key, mime, buffer.length, sha256, uploaderId],
    );
    return rows[0]!;
  });

  return { id: media.id, url: `/media/${key}` };
}
