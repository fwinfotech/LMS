import { afterEach, describe, expect, it } from 'vitest';

import { buildAppFull } from './app';
import { loadConfig } from './config';

/**
 * INV-RATELIMIT-ENVELOPE (primary): over-limit traffic ALWAYS returns HTTP 429 in the `{ error, meta }`
 * envelope with the machine-readable code `RATE_LIMITED` and a `Retry-After` header — NEVER a 500,
 * across varied routes and methods (FR-015, SC-004). The request id is present in `meta`.
 */
describe('INV-RATELIMIT-ENVELOPE', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    if (close) await close();
    close = undefined;
  });

  it('over-limit is always a 429 RATE_LIMITED envelope, never a 500, across routes/methods', async () => {
    const built = buildAppFull({
      config: loadConfig({}),
      rateLimit: { max: 1, timeWindow: '1 minute' },
      extend: (app) => {
        app.get('/v1/a', async () => ({ data: {}, meta: {} }));
        app.post('/v1/b', async () => ({ data: {}, meta: {} }));
        app.delete('/v1/c', async () => ({ data: {}, meta: {} }));
      },
    });
    const { app } = built;
    close = () => app.close();

    const cases: { method: 'GET' | 'POST' | 'DELETE'; url: string }[] = [
      { method: 'GET', url: '/v1/a' },
      { method: 'POST', url: '/v1/b' },
      { method: 'DELETE', url: '/v1/c' },
    ];

    for (const c of cases) {
      const ip = `172.16.0.${cases.indexOf(c) + 1}`;
      // First request consumes the single allowed slot.
      await app.inject({ method: c.method, url: c.url, remoteAddress: ip });
      // Every subsequent request is over-limit and MUST be a clean 429 envelope.
      for (let i = 0; i < 3; i++) {
        const res = await app.inject({ method: c.method, url: c.url, remoteAddress: ip });
        expect(res.statusCode, `${c.method} ${c.url} must be 429`).toBe(429);
        expect(res.statusCode).not.toBe(500);
        const body = res.json();
        expect(body.error.code).toBe('RATE_LIMITED');
        expect(body.meta.requestId).toEqual(expect.any(String));
        expect(res.headers['retry-after']).toBeTruthy();
      }
    }
  });
});
