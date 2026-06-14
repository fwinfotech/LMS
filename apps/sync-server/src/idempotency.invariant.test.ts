import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import { envelope } from '@novaflow/shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * EXACTLY-ONCE (Art. VI): a POST replayed with the same Idempotency-Key produces exactly one
 * effect; the replay returns the cached response. Different keys each run the effect.
 */
describe.skipIf(!hasTestDb)('EXACTLY-ONCE: idempotent POST replay', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const appWithCounter = () => {
    const app = buildApp({ pool });
    let count = 0;
    app.post('/effect', async () => {
      count += 1;
      return envelope({ count });
    });
    return { app, getCount: () => count };
  };

  const headers = (key: string) => ({
    'x-account-id': 'a',
    'x-workspace-id': 'w',
    'idempotency-key': key,
  });

  it('runs the effect once across a replay and returns the cached response', async () => {
    const { app, getCount } = appWithCounter();
    const r1 = await app.inject({ method: 'POST', url: '/effect', headers: headers('k1') });
    const r2 = await app.inject({ method: 'POST', url: '/effect', headers: headers('k1') });

    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r1.json()).toEqual(r2.json());
    expect(r1.json()).toEqual({ data: { count: 1 }, meta: {} });
    expect(getCount()).toBe(1);
    await app.close();
  });

  it('runs the effect for each distinct key', async () => {
    const { app, getCount } = appWithCounter();
    await app.inject({ method: 'POST', url: '/effect', headers: headers('k1') });
    await app.inject({ method: 'POST', url: '/effect', headers: headers('k2') });
    expect(getCount()).toBe(2);
    await app.close();
  });
});
