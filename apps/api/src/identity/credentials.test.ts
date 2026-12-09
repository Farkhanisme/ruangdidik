import { describe, expect, it } from 'vitest';
import {
  CREDENTIAL_ROLES,
  formatUsername,
  generatePassword,
  isCredentialRole,
  usernamePrefix,
} from './credentials.js';

describe('usernamePrefix', () => {
  it('memakai prefix sekolah, atau kode sekolah bila kosong', () => {
    expect(usernamePrefix('MTs-ALFALAH')).toBe('mtsalfalah');
    expect(usernamePrefix('ALFALAH', 'mts1')).toBe('mts1');
    expect(usernamePrefix('ALFALAH', null)).toBe('alfalah');
  });
});

describe('formatUsername', () => {
  it('memakai pola {prefix}-{ROLE}-{NNNNN}', () => {
    expect(formatUsername('alfalah', 'school_admin', 1)).toBe('alfalah-ADM-00001');
    expect(formatUsername('alfalah', 'student', 42)).toBe('alfalah-SIS-00042');
    expect(formatUsername('alfalah', 'guardian', 123456)).toBe('alfalah-WAL-123456');
  });

  it('menolak nomor urut yang bukan bilangan bulat positif', () => {
    expect(() => formatUsername('alfalah', 'student', 0)).toThrow();
    expect(() => formatUsername('alfalah', 'student', 1.5)).toThrow();
  });

  it('hanya menerima peran kredensial, bukan platform_admin', () => {
    expect(CREDENTIAL_ROLES).not.toContain('platform_admin');
    expect(isCredentialRole('platform_admin')).toBe(false);
    expect(isCredentialRole('teacher_staff')).toBe(true);
  });
});

describe('generatePassword', () => {
  it('panjang 12 dan memuat huruf kecil, besar, angka, serta simbol', () => {
    for (let i = 0; i < 200; i += 1) {
      const password = generatePassword();
      expect(password).toHaveLength(12);
      expect(password).toMatch(/[a-z]/);
      expect(password).toMatch(/[A-Z]/);
      expect(password).toMatch(/[2-9]/);
      expect(password).toMatch(/[!@#$%*?]/);
      expect(password).not.toMatch(/[l1o0I]/);
    }
  });

  it('tidak mengulang password pada 1000 pembuatan', () => {
    const seen = new Set(Array.from({ length: 1000 }, () => generatePassword()));
    expect(seen.size).toBe(1000);
  });

  it('menerima sumber acak yang disuntik (bisa diuji deterministik)', () => {
    const password = generatePassword(() => 0);
    expect(password).toHaveLength(12);
    expect([...password].sort()).toEqual([...'aA2!aaaaaaaa'].sort());
  });
});
