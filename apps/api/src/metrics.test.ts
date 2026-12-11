import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { createMetrics } from './metrics.js';

describe('createMetrics', () => {
  it('mengelompokkan status dan menghitung p95 jendela 5 menit', () => {
    const now = 1_000_000;
    const metrics = createMetrics(() => now);
    for (const [status, ms] of [
      [200, 10],
      [201, 20],
      [302, 30],
      [404, 40],
      [500, 50],
    ] as const) {
      metrics.observe(status, ms);
    }

    const snapshot = metrics.snapshot();
    expect(snapshot.requests).toEqual({
      total: 5,
      byClass: { '2xx': 2, '3xx': 1, '4xx': 1, '5xx': 1 },
    });
    expect(snapshot.window).toMatchObject({
      requests: 5,
      errors5xx: 1,
      errorRatePct: 20,
      p95Ms: 50,
      avgMs: 30,
    });
  });

  it('membuang sampel yang lebih tua dari jendela', () => {
    let now = 0;
    const metrics = createMetrics(() => now);
    metrics.observe(200, 10);
    now = 5 * 60_000 + 1;
    metrics.observe(500, 20);

    const snapshot = metrics.snapshot();
    expect(snapshot.requests.total).toBe(2);
    expect(snapshot.window).toMatchObject({ requests: 1, errors5xx: 1, errorRatePct: 100 });
  });
});

describe('GET /metrics', () => {
  it('hanya melayani jaringan internal dan tidak di-cache', async () => {
    const app = buildApp({
      db: { query: async () => ({ rows: [] }) },
      redis: { ping: async () => 'PONG' },
    });

    const ok = await app.inject({ method: 'GET', url: '/metrics' });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json()).toHaveProperty('requests.total');
    expect(ok.json()).toHaveProperty('window.p95Ms');

    const denied = await app.inject({
      method: 'GET',
      url: '/metrics',
      remoteAddress: '203.0.113.5',
    });
    expect(denied.statusCode).toBe(403);
    await app.close();
  });
});
