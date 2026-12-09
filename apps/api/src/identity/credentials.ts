import { randomInt } from 'node:crypto';

/** Kunci urutan kredensial per peran (docs/04 F.2: `{KODE}-{ROLE}-{NNNNN}`). */
export const ROLE_KEYS = {
  school_admin: 'ADM',
  principal: 'KEP',
  teacher_staff: 'GRU',
  student: 'SIS',
  guardian: 'WAL',
} as const;

export type CredentialRole = keyof typeof ROLE_KEYS;

export const CREDENTIAL_ROLES = Object.keys(ROLE_KEYS) as CredentialRole[];

export function isCredentialRole(value: string): value is CredentialRole {
  return value in ROLE_KEYS;
}

/** `username_prefix` sekolah bila ada, selain itu kode sekolah; hanya [a-z0-9]. */
export function usernamePrefix(code: string, prefix?: string | null): string {
  return (prefix ?? code).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function formatUsername(prefix: string, role: CredentialRole, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) throw new Error('Nomor urut kredensial tidak valid');
  return `${prefix}-${ROLE_KEYS[role]}-${String(seq).padStart(5, '0')}`;
}

// Tanpa karakter mirip (l/1, o/0, I) agar mudah dibacakan ke pengguna.
const LOWER = 'abcdefghijkmnpqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%*?';
const ALL = LOWER + UPPER + DIGITS + SYMBOLS;

const PASSWORD_LENGTH = 12;

/**
 * Password sementara 12 karakter, dijamin memuat keempat kelas karakter
 * agar lolos kebijakan apa pun saat pengguna menggantinya.
 */
export function generatePassword(random: (max: number) => number = randomInt): string {
  const pick = (charset: string) => charset[random(charset.length)];
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < PASSWORD_LENGTH) chars.push(pick(ALL));

  // Fisher-Yates agar posisi kelas karakter tidak selalu sama.
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = random(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}
