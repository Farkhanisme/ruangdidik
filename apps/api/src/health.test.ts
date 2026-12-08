import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { DomainError } from './errors.js';

const healthy = {
  db: { query: async () => ({ rows: [] }) },
  redis: { ping: async () => 'PONG' },
};

describe('GET /health', () => {
  it('200 saat DB dan Redis sehat', async () => {
    const app = buildApp(healthy);
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', checks: { db: 'ok', redis: 'ok' } });
    expect(res.headers['x-request-id']).toBeTruthy();
    await app.close();
  });

  it('503 saat DB mati', async () => {
    const app = buildApp({
      db: { query: async () => Promise.reject(new Error('down')) },
      redis: healthy.redis,
    });
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(503);
    expect(res.json().checks).toEqual({ db: 'fail', redis: 'ok' });
    await app.close();
  });

  it('503 saat Redis tidak membalas PONG', async () => {
    const app = buildApp({ db: healthy.db, redis: { ping: async () => '' } });
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(503);
    expect(res.json().checks.redis).toBe('fail');
    await app.close();
  });

  it('memakai x-request-id dari klien', async () => {
    const app = buildApp(healthy);
    const res = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'req-123' },
    });

    expect(res.headers['x-request-id']).toBe('req-123');
    await app.close();
  });
});

describe('error handler', () => {
  it('rute tak dikenal memakai format error standar', async () => {
    const app = buildApp(healthy);
    const res = await app.inject({ method: 'GET', url: '/tidak-ada' });

    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatchObject({ code: 'NOT_FOUND' });
    await app.close();
  });
  it('meneruskan kode domain dan status', async () => {
    const app = buildApp(healthy);
    app.get('/boom', () => {
      throw new DomainError('EXAM_FROZEN', 'Ujian dibekukan', 409);
    });

    const res = await app.inject({ method: 'GET', url: '/boom' });

    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: 'EXAM_FROZEN', message: 'Ujian dibekukan' });
    await app.close();
  });

  it('menyembunyikan pesan error tak terduga', async () => {
    const app = buildApp(healthy);
    app.get('/kaboom', () => {
      throw new Error('rahasia internal');
    });

    const res = await app.inject({ method: 'GET', url: '/kaboom' });

    expect(res.statusCode).toBe(500);
    expect(res.json().error).toMatchObject({ code: 'INTERNAL' });
    expect(res.body).not.toContain('rahasia internal');
    await app.close();
  });
});
