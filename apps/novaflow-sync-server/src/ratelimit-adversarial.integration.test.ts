import { afterEach, describe, expect, it } from 'vitest';

import { buildAppFull } from './app';
import { loadConfig } from './config';
import { REQUEST_ID_HEADER } from './observability/request-id';

/**
 * Adversarial red-team pass on the limiter + observability (rate limiting is on the constitution's
 * risky-slice list). Covers: an anonymous (principal-less) flood stays bounded by network identity;
 * a hostile/oversized correlation header cannot forge or pollute a log line; and no cross-tenant data
 * leaks into /metrics.
 */
describe('rate-limit + observability (adversarial)', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    if (close) await close();
    close = undefined;
  });

  it('an anonymous flood from one IP is bounded (keyed by network identity)', async () => {
    const { app } = buildAppFull({
      config: loadConfig({}),
      rateLimit: { max: 2, timeWindow: '1 minute' },
      extend: (a) => a.get('/v1/x', async () => ({ data: {}, meta: {} })),
    });
    close = () => app.close();

    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await app.inject({ method: 'GET', url: '/v1/x', remoteAddress: '203.0.113.7' });
      statuses.push(res.statusCode);
    }
    // The first 2 pass; the rest are throttled — the anonymous flood cannot run unbounded.
    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(4);
  });

  it('a hostile oversized correlation header cannot forge or pollute a log line', async () => {
    const lines: Record<string, unknown>[] = [];
    const { app } = buildAppFull({
      config: loadConfig({}),
      enableRateLimit: false,
      observability: { onCompletion: (r) => lines.push(r) },
      extend: (a) => a.get('/v1/x', async () => ({ data: {}, meta: {} })),
    });
    close = () => app.close();

    const hostile = `inject\r\n{"level":"fatal","msg":"forged"}` + 'A'.repeat(5000);
    const res = await app.inject({
      method: 'GET',
      url: '/v1/x',
      headers: { [REQUEST_ID_HEADER]: hostile },
    });

    const id = String(lines[0]!.requestId);
    // No CR/LF (no new-line log injection) and bounded length: the forged JSON cannot be a separate
    // log record — the structural injection vectors (CRLF, quotes, braces) are all stripped.
    expect(id).not.toMatch(/[\r\n]/);
    expect(id.length).toBeLessThanOrEqual(200);
    expect(id).not.toMatch(/["{}]/);
    // The whole emitted line remains a single, valid JSON object (no forged second record).
    const emitted = JSON.stringify(lines[0]);
    expect(emitted.split('\n')).toHaveLength(1);
    expect(() => JSON.parse(emitted)).not.toThrow();
    // The echoed header is the same sanitised id (a caller cannot smuggle CRLF into the header).
    expect(res.headers[REQUEST_ID_HEADER]).toBe(id);
  });

  it('no cross-tenant identifier leaks into /metrics under multi-tenant traffic', async () => {
    const { app } = buildAppFull({
      config: loadConfig({ METRICS_ENABLED: 'true' }),
      enableRateLimit: false,
    });
    close = () => app.close();

    // Two different workspaces hit the same route.
    let ws = 'ws-AAAA';
    app.addHook('onRequest', async (req) => {
      req.principal = { accountId: 'acc', workspaceId: ws, role: 'org_owner' };
    });
    app.get('/v1/work', async () => ({ data: {}, meta: {} }));

    await app.inject({ method: 'GET', url: '/v1/work' });
    ws = 'ws-BBBB';
    await app.inject({ method: 'GET', url: '/v1/work' });

    const res = await app.inject({ method: 'GET', url: '/metrics' });
    expect(res.body).not.toContain('ws-AAAA');
    expect(res.body).not.toContain('ws-BBBB');
    // Aggregate counter merged both tenants under one route series.
    expect(res.body).toContain('http_requests_total{route="/v1/work",method="GET",status_class="2xx"} 2');
  });
});
