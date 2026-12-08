import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';

describe('password Argon2id', () => {
  it('menyimpan hash, bukan plaintext, dan bisa diverifikasi', async () => {
    const digest = await hashPassword('rahasia-uji');

    expect(digest.startsWith('$argon2id$')).toBe(true);
    expect(digest).not.toContain('rahasia-uji');
    expect(await verifyPassword('rahasia-uji', digest)).toBe(true);
    expect(await verifyPassword('salah', digest)).toBe(false);
  });

  it('hash rusak dianggap gagal, bukan error', async () => {
    expect(await verifyPassword('apa pun', 'bukan-hash')).toBe(false);
  });
});
