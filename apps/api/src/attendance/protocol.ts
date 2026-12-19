import { createHmac, timingSafeEqual } from 'node:crypto';

export const DEVICE_TIMESTAMP_TOLERANCE_SECONDS = 300;
export const DEVICE_BATCH_MAX_EVENTS = 50;
const DAY_MS = 86_400_000;

export function signDeviceBatch(
  secret: string,
  serial: string,
  timestamp: string,
  rawBody: string,
): string {
  return createHmac('sha256', secret).update(`${serial}|${timestamp}|${rawBody}`).digest('hex');
}

export function verifyDeviceBatchSignature(
  secret: string,
  serial: string,
  timestamp: string,
  rawBody: string,
  signature: string,
): boolean {
  const provided = signature.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  const expected = Buffer.from(signDeviceBatch(secret, serial, timestamp, rawBody), 'hex');
  return timingSafeEqual(expected, Buffer.from(provided, 'hex'));
}

export function parseDeviceTimestamp(value: string): number | null {
  if (!/^\d{1,12}$/.test(value.trim())) return null;
  return Number(value.trim());
}

export function isFreshDeviceTimestamp(
  timestampSeconds: number,
  nowMs: number = Date.now(),
  toleranceSeconds: number = DEVICE_TIMESTAMP_TOLERANCE_SECONDS,
): boolean {
  const nowSeconds = Math.floor(nowMs / 1000);
  return Math.abs(nowSeconds - timestampSeconds) <= toleranceSeconds;
}

export interface LocalDateTime {
  date: string;
  time: string;
}

export function localDateTime(iso: string, timeZone: string): LocalDateTime {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(iso)).map((part) => [part.type, part.value]),
  );
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${hour}:${parts.minute}:${parts.second}`,
  };
}

export function classifyArrival(
  localTime: string,
  lateAfter: string,
  absentAfter: string,
): { status: 'present' | 'late'; note: string | null } {
  if (localTime > absentAfter) {
    return { status: 'late', note: 'Scan setelah batas absen' };
  }
  if (localTime > lateAfter) {
    return { status: 'late', note: null };
  }
  return { status: 'present', note: null };
}

export function isEventTooOld(
  capturedAt: string,
  nowMs: number = Date.now(),
  days: number = 7,
): boolean {
  return new Date(capturedAt).getTime() < nowMs - days * DAY_MS;
}
