import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildAppFull } from './app';
import { loadConfig } from './config';

/**
 * The limiter is driven via `app.inject`, with `remoteAddress` distinguishing callers by IP so two
 * distinct callers are counted independently (FR-014). A low `max` trips the limit deterministically.
 * Test routes are registered through the `extend` seam so they load in the same context as the real
 * routes (after the limiter) and are subject to its hooks.
 */
function lowLimitApp(extend?: (app: FastifyInstance) => void) {
  const lines: Record<string, unknown>[] = [];
  const built = buildAppFull({
    config: loadConfig({ METRICS_ENABLED: 'true' }),
    rateLimit: { max: 3, timeWindow: '1 minute' },
    observability: { onCompletion: (r) => lines.push(r) },
    extend: (app) => {
      app.get('/v1/ping', async () => ({ data: { pong: true }, meta: {} }));
      extend?.(app);
    },
  });
  return { ...built, lines };
}

describe('rate limiter (integration)', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    if (close) await close();
    close = undefined;
  });

  it('first N succeed with rate-limit headers, then 429 with RATE_LIMITED + Retry-After', async () => {
    const { app, lines } = lowLimitApp();
    close = () => app.close();

    const responses = [];
    for (let i = 0; i < 4; i++) {
      responses.push(await app.inject({ method: 'GET', url: '/v1/ping', remoteAddress: '10.0.0.1' }));
    }

    const r1 = responses[0]!;
    const r2 = responses[1]!;
    const r3 = responses[2]!;
    const r4 = responses[3]!;
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r3.statusCode).toBe(200);
    expect(r1.headers['x-ratelimit-limit']).toBe('3');
    expect(r1.headers['x-ratelimit-remaining']).toBe('2');

    expect(r4.statusCode).toBe(429);
    expect(r4.json().error.code).toBe('RATE_LIMITED');
    expect(r4.json().meta.requestId).toEqual(expect.any(String));
    expect(r4.headers['retry-after']).toBeTruthy();

    // The 429 is logged + counted (FR-019).
    const throttled = lines.find((l) => l.status === 429);
    expect(throttled).toBeDefined();
    expect(throttled?.errorCode).toBe('RATE_LIMITED');

    const metrics = await app.inject({ method: 'GET', url: '/metrics' });
    expect(metrics.body).toContain('http_errors_total{code="RATE_LIMITED"}');
  });

  it('a second caller is counted independently and not throttled', async () => {
    const { app } = lowLimitApp();
    close = () => app.close();

    // Caller A exhausts the limit.
    for (let i = 0; i < 4; i++) {
      await app.inject({ method: 'GET', url: '/v1/ping', remoteAddress: '10.0.0.1' });
    }
    // Caller B is fresh.
    const b = await app.inject({ method: 'GET', url: '/v1/ping', remoteAddress: '10.0.0.2' });
    expect(b.statusCode).toBe(200);
  });

  it('/v1/health is exempt from the limiter', async () => {
    const { app } = lowLimitApp();
    close = () => app.close();

    for (let i = 0; i < 10; i++) {
      const res = await app.inject({ method: 'GET', url: '/v1/health', remoteAddress: '10.0.0.9' });
      expect(res.statusCode).toBe(200);
    }
  });
});
