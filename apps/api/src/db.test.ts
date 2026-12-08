import { describe, expect, it } from 'vitest';
import { appDatabaseUrl } from './db.js';

describe('appDatabaseUrl', () => {
  it('mengganti kredensial, mempertahankan host dan database', () => {
    const url = appDatabaseUrl('postgres://simos:rahasia@db.internal:5433/simos', 'kunci-app');

    expect(url).toBe('postgres://app_rw:kunci-app@db.internal:5433/simos');
  });
});
