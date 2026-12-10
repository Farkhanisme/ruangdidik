import { createHmac } from 'node:crypto';

export interface PackagePayload {
  exam: Record<string, unknown>;
  classes: { id: string; name: string; gradeLevel: number }[];
  questions: {
    id: string;
    position: number;
    code: string | null;
    stemText: string;
    direction: string;
    groupId: string | null;
    stimulus: { text: string; direction: string } | null;
    stemMediaUrl?: string | null;
    scoreWeight: number;
    options: {
      id: string;
      label: string;
      contentText: string | null;
      contentMediaId: string | null;
      contentMediaUrl?: string | null;
      isCorrect: boolean;
    }[];
  }[];
}

/** JSON kanonis: urutan kunci mengikuti objek yang dibangun pemanggil. */
export function packageJson(payload: PackagePayload): string {
  return JSON.stringify(payload);
}

export function checksumOf(json: string): string {
  return createHmac('sha256', '').update(json).digest('hex');
}

/** HMAC-SHA256 checksum dengan AUTH_SECRET; aplikasi siswa bisa memverifikasi. */
export function signChecksum(secret: string, checksum: string): string {
  return createHmac('sha256', secret).update(checksum).digest('hex');
}
