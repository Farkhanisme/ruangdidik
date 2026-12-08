export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

export interface LockState {
  failedAttempts: number;
  lockedUntil: Date | null;
}

/**
 * Hitungan direset saat kunci dipasang, supaya setelah 15 menit user mendapat
 * 5 percobaan baru — bukan langsung terkunci lagi oleh sisa hitungan lama.
 */
export function nextLockState(failedAttempts: number, now: Date): LockState {
  const next = failedAttempts + 1;
  if (next < MAX_FAILED_ATTEMPTS) return { failedAttempts: next, lockedUntil: null };
  return { failedAttempts: 0, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000) };
}

export function isLocked(lockedUntil: Date | null, now: Date): boolean {
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime();
}
