/**
 * Metrik proses sederhana tanpa dependency: cukup untuk dashboard dan alert
 * 15 menit. Sampel 5 menit terakhir disimpan di memori (maks 2.000 request).
 */
const WINDOW_MS = 5 * 60_000;
const MAX_SAMPLES = 2_000;

export type StatusClass = '2xx' | '3xx' | '4xx' | '5xx';

export interface MetricsSnapshot {
  at: string;
  uptimeSeconds: number;
  memoryRssMb: number;
  requests: { total: number; byClass: Record<StatusClass, number> };
  window: {
    seconds: number;
    requests: number;
    errors5xx: number;
    errorRatePct: number;
    p95Ms: number;
    avgMs: number;
  };
}

const classify = (status: number): StatusClass =>
  status >= 500 ? '5xx' : status >= 400 ? '4xx' : status >= 300 ? '3xx' : '2xx';

const round = (value: number, digits = 1) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export function createMetrics(now: () => number = Date.now) {
  const startedAt = now();
  const samples: { at: number; status: number; ms: number }[] = [];
  const byClass: Record<StatusClass, number> = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
  let total = 0;

  return {
    observe(status: number, ms: number) {
      total += 1;
      byClass[classify(status)] += 1;
      samples.push({ at: now(), status, ms });
      if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
    },
    snapshot(): MetricsSnapshot {
      const cutoff = now() - WINDOW_MS;
      const recent = samples.filter((sample) => sample.at >= cutoff);
      const durations = recent.map((sample) => sample.ms).sort((a, b) => a - b);
      const errors5xx = recent.filter((sample) => sample.status >= 500).length;
      const p95 = durations[Math.max(0, Math.ceil(durations.length * 0.95) - 1)] ?? 0;
      const sum = durations.reduce((acc, value) => acc + value, 0);

      return {
        at: new Date(now()).toISOString(),
        uptimeSeconds: Math.round((now() - startedAt) / 1000),
        memoryRssMb: round(process.memoryUsage().rss / 1024 / 1024),
        requests: { total, byClass: { ...byClass } },
        window: {
          seconds: WINDOW_MS / 1000,
          requests: recent.length,
          errors5xx,
          errorRatePct: recent.length ? round((errors5xx / recent.length) * 100, 2) : 0,
          p95Ms: round(p95),
          avgMs: recent.length ? round(sum / recent.length) : 0,
        },
      };
    },
  };
}

export type Metrics = ReturnType<typeof createMetrics>;

/** Satu registry per proses; hook di buildApp menulis ke sini. */
export const metrics = createMetrics();

/**
 * Port API hanya dipublikasikan ke 127.0.0.1, dan Caddy tidak merutekan
 * `/metrics`. Koneksi dari host lewat Docker terlihat sebagai gateway privat,
 * jadi loopback + RFC1918 diterima; alamat publik tetap ditolak.
 */
export const isInternal = (ip: string) => {
  const clean = ip.replace(/^::ffff:/, '');
  if (clean === '::1' || clean === '127.0.0.1') return true;
  const parts = clean.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) return false;
  return (
    parts[0] === 10 ||
    (parts[0] === 172 && parts[1]! >= 16 && parts[1]! <= 31) ||
    (parts[0] === 192 && parts[1] === 168)
  );
};
