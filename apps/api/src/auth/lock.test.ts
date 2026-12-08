import { describe, expect, it } from 'vitest';
import { MAX_FAILED_ATTEMPTS, isLocked, nextLockState } from './lock.js';

const now = new Date('2026-12-08T06:00:00Z');

describe('lockout login', () => {
  it('menambah hitungan dan belum mengunci di bawah batas', () => {
    for (let failed = 0; failed < MAX_FAILED_ATTEMPTS - 1; failed += 1) {
      expect(nextLockState(failed, now)).toEqual({ failedAttempts: failed + 1, lockedUntil: null });
    }
  });

  it('mengunci 15 menit pada percobaan ke-5 dan mereset hitungan', () => {
    const state = nextLockState(MAX_FAILED_ATTEMPTS - 1, now);

    expect(state.failedAttempts).toBe(0);
    expect(state.lockedUntil?.toISOString()).toBe('2026-12-08T06:15:00.000Z');
  });

  it('isLocked menghormati waktu', () => {
    expect(isLocked(new Date('2026-12-08T06:15:00Z'), now)).toBe(true);
    expect(isLocked(new Date('2026-12-08T05:59:00Z'), now)).toBe(false);
    expect(isLocked(null, now)).toBe(false);
  });
});
