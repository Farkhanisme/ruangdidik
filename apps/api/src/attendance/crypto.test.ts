import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptDeviceSecret,
  encryptDeviceSecret,
  generateDeviceSecret,
  isValidDeviceSecretKey,
  parseDeviceSecretKey,
} from './crypto.js';

describe('secret perangkat absensi', () => {
  it('menerima kunci 32 byte dalam hex atau base64', () => {
    const raw = randomBytes(32);
    expect(parseDeviceSecretKey(raw.toString('hex'))).toEqual(raw);
    expect(parseDeviceSecretKey(raw.toString('base64'))).toEqual(raw);
    expect(isValidDeviceSecretKey('terlalu-pendek')).toBe(false);
    expect(() => parseDeviceSecretKey('terlalu-pendek')).toThrow();
  });

  it('mengenkripsi dan mendekripsi tanpa membocorkan secret', () => {
    const key = randomBytes(32);
    const secret = generateDeviceSecret();
    const first = encryptDeviceSecret(secret, key);
    const second = encryptDeviceSecret(secret, key);

    expect(secret).toHaveLength(43);
    expect(first.startsWith('v1:')).toBe(true);
    expect(first).not.toContain(secret);
    expect(second).not.toBe(first);
    expect(decryptDeviceSecret(first, key)).toBe(secret);
    expect(decryptDeviceSecret(second, key)).toBe(secret);
  });

  it('menolak ciphertext rusak dan kunci yang salah', () => {
    const key = randomBytes(32);
    const ciphertext = encryptDeviceSecret('rahasia-perangkat', key);
    const parts = ciphertext.split(':');
    const data = Buffer.from(parts[3]!, 'base64url');
    data[0] = data[0]! ^ 0xff;
    parts[3] = data.toString('base64url');
    const tampered = parts.join(':');

    expect(() => decryptDeviceSecret(tampered, key)).toThrow();
    expect(() => decryptDeviceSecret(ciphertext, randomBytes(32))).toThrow();
    expect(() => decryptDeviceSecret('bukan-envelope', key)).toThrow();
  });
});
