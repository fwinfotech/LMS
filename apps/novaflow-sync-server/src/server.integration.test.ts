import type { Pool } from '@repo/novaflow-database';
import { createTestPool, hasTestDb } from '@repo/novaflow-database/testing';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { buildAppFull } from './app';
import { loadConfig } from './config';
import { gracefulShutdown, migrateWithRetry } from './server';

describe.skipIf(!hasTestDb)('server boot + shutdown (integration)', () => {
  const pools: Pool[] = [];
  afterAll(async () => {
    await Promise.all(pools.map((p) => p.end().catch(() => undefined)));
  });

  it('migrateWithRetry applies migrations against a ready DB', async () => {
    const pool = createTestPool();
    pools.push(pool);
    // Idempotent: applying again returns no newly-applied names.
    await migrateWithRetry(pool, { attempts: 3, backoffMs: 1 });
    const second = await migrateWithRetry(pool, { attempts: 3, backoffMs: 1 });
    expect(Array.isArray(second)).toBe(true);
  });

  it('migrateWithRetry tolerates a not-yet-ready DB (retries rather than crash-looping)', async () => {
    let calls = 0;
    const flaky = {
      // Fail the first two connectivity probes, then succeed and migrate.
      query: vi.fn(async (sql: string) => {
        if (sql === 'SELECT 1') {
          calls++;
          if (calls < 3) throw new Error('ECONNREFUSED');
          return { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => ({
        query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
        release: vi.fn(),
      })),
    } as unknown as Pool;

    const sleep = vi.fn(async () => undefined);
    await migrateWithRetry(flaky, { attempts: 5, backoffMs: 1, sleep, log: () => undefined });
    expect(calls).toBe(3); // two failures + one success
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('migrateWithRetry fails loudly when the DB never becomes ready', async () => {
    const dead = {
      query: vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    } as unknown as Pool;
    await expect(
      migrateWithRetry(dead, { attempts: 3, backoffMs: 1, sleep: async () => undefined, log: () => undefined }),
    ).rejects.toThrow(/not reachable/);
  });

  it('graceful shutdown drains in-flight requests with zero dropped responses', async () => {
    const pool = createTestPool();
    pools.push(pool);
    await migrateWithRetry(pool, { attempts: 3, backoffMs: 1 });

    let resolveInflight: (() => void) | undefined;
    const started = new Promise<void>((r) => (resolveInflight = r));
    let completed = false;

    const { app } = buildAppFull({
      pool,
      config: loadConfig({}),
      enableRateLimit: false,
      extend: (a) => {
        a.get('/v1/slow', async () => {
          resolveInflight?.();
          await new Promise((r) => setTimeout(r, 50));
          completed = true;
          return { data: { ok: true }, meta: {} };
        });
      },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    // Fire an in-flight request (Connection: close so the keep-alive socket cannot block the drain),
    // wait until the handler is running, then trigger the graceful shutdown.
    const controller = new AbortController();
    const inflight = fetch(`http://127.0.0.1:${port}/v1/slow`, {
      headers: { connection: 'close' },
      signal: controller.signal,
    }).then(async (r) => ({ status: r.status, body: await r.text() }));

    await started;
    const code = await gracefulShutdown(app, loadConfig({ SHUTDOWN_TIMEOUT_MS: '5000' }), async () => undefined);

    const res = await inflight;
    expect(res.status).toBe(200); // the in-flight request was NOT dropped (SC-008)
    expect(completed).toBe(true);
    expect(code).toBe(0);
  }, 15_000);
});
