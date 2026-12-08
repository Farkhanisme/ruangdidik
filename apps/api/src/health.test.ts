import { describe, expect, it } from 'vitest';
import { buildApp, clientIp } from './app.js';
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

describe('trustProxy', () => {
  it('memakai IP klien dari X-Forwarded-For, bukan 127.0.0.1', async () => {
    const app = buildApp(healthy);
    app.get('/ip', (request) => ({ ip: request.ip }));

    const res = await app.inject({
      method: 'GET',
      url: '/ip',
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });

    expect(res.json().ip).toBe('203.0.113.9');
    await app.close();
  });
});

describe('clientIp', () => {
  it('memakai CF-Connecting-IP bila ada', () => {
    expect(clientIp({ headers: { 'cf-connecting-ip': '203.0.113.9' }, ip: '172.18.0.1' })).toBe(
      '203.0.113.9',
    );
  });

  it('jatuh ke request.ip bila header kosong', () => {
    expect(clientIp({ headers: {}, ip: '127.0.0.1' })).toBe('127.0.0.1');
    expect(clientIp({ headers: { 'cf-connecting-ip': '' }, ip: '127.0.0.1' })).toBe('127.0.0.1');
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
