import { describe, expect, it } from 'vitest';
import {
  classifyArrival,
  isEventTooOld,
  isFreshDeviceTimestamp,
  localDateTime,
  parseDeviceTimestamp,
  signDeviceBatch,
  verifyDeviceBatchSignature,
} from './protocol.js';

describe('protokol perangkat absensi', () => {
  it('menandatangani serial, timestamp, dan body dengan HMAC-SHA256', () => {
    const secret = 'secret-perangkat';
    const serial = 'ESP-001';
    const timestamp = '1797650000';
    const body = '{"events":[]}';
    const signature = signDeviceBatch(secret, serial, timestamp, body);

    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyDeviceBatchSignature(secret, serial, timestamp, body, signature)).toBe(true);
    expect(verifyDeviceBatchSignature(secret, serial, timestamp, `${body} `, signature)).toBe(
      false,
    );
    expect(verifyDeviceBatchSignature(secret, 'ESP-002', timestamp, body, signature)).toBe(false);
    expect(verifyDeviceBatchSignature('secret-lain', serial, timestamp, body, signature)).toBe(
      false,
    );
    expect(verifyDeviceBatchSignature(secret, serial, timestamp, body, 'bukan-hex')).toBe(false);
  });

  it('membatasi timestamp dalam 5 menit', () => {
    const now = 1_800_000_000_000;
    const nowSeconds = Math.floor(now / 1000);
    expect(parseDeviceTimestamp(String(nowSeconds))).toBe(nowSeconds);
    expect(parseDeviceTimestamp('abc')).toBeNull();
    expect(isFreshDeviceTimestamp(nowSeconds, now)).toBe(true);
    expect(isFreshDeviceTimestamp(nowSeconds - 300, now)).toBe(true);
    expect(isFreshDeviceTimestamp(nowSeconds + 300, now)).toBe(true);
    expect(isFreshDeviceTimestamp(nowSeconds - 301, now)).toBe(false);
    expect(isFreshDeviceTimestamp(nowSeconds + 301, now)).toBe(false);
  });

  it('mengonversi captured_at ke tanggal dan jam zona sekolah', () => {
    expect(localDateTime('2027-04-01T23:12:03Z', 'Asia/Jakarta')).toEqual({
      date: '2027-04-02',
      time: '06:12:03',
    });
    expect(localDateTime('2027-04-01T23:12:03Z', 'UTC')).toEqual({
      date: '2027-04-01',
      time: '23:12:03',
    });
  });

  it('menentukan present, late, dan catatan setelah batas absen', () => {
    expect(classifyArrival('07:00:00', '07:15:00', '09:00:00')).toEqual({
      status: 'present',
      note: null,
    });
    expect(classifyArrival('07:15:01', '07:15:00', '09:00:00')).toEqual({
      status: 'late',
      note: null,
    });
    expect(classifyArrival('09:00:01', '07:15:00', '09:00:00')).toEqual({
      status: 'late',
      note: 'Scan setelah batas absen',
    });
  });

  it('menolak event lebih tua dari 7 hari', () => {
    const now = Date.parse('2027-04-10T00:00:00Z');
    expect(isEventTooOld('2027-04-03T00:00:00Z', now)).toBe(false);
    expect(isEventTooOld('2027-04-02T23:59:59Z', now)).toBe(true);
  });
});
