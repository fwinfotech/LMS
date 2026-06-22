import { afterEach, describe, expect, it } from 'vitest';

import { buildAppFull } from './app';
import { loadConfig } from './config';
import { REQUEST_ID_HEADER } from './observability/request-id';

/**
 * Drives a real Fastify instance via `app.inject` (no socket, no DB). We capture the structured
 * completion records via the injectable `onCompletion` sink so we can assert exactly one line per
 * request with the required fields (FR-003, SC-001/SC-002).
 */
function makeApp() {
  const lines: Record<string, unknown>[] = [];
  const built = buildAppFull({
    config: loadConfig({ METRICS_ENABLED: 'true' }),
    enableRateLimit: false,
    observability: { onCompletion: (r) => lines.push(r) },
  });
  return { ...built, lines };
}

describe('observability (integration)', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    if (close) await close();
    close = undefined;
  });

  it('emits exactly one completion line per request with id/method/route/status/latency', async () => {
    const { app, lines } = makeApp();
    close = () => app.close();

    await app.inject({ method: 'GET', url: '/v1/health' });
    await app.inject({ method: 'GET', url: '/v1/nope' });

    expect(lines).toHaveLength(2);
    const ok = lines[0]!;
    const notFound = lines[1]!;
    expect(ok).toMatchObject({ method: 'GET', route: '/v1/health', status: 200 });
    expect(ok.requestId).toEqual(expect.any(String));
    expect(ok.latencyMs).toEqual(expect.any(Number));
    expect(notFound).toMatchObject({ method: 'GET', status: 404, errorCode: 'NOT_FOUND' });
  });

  it('echoes the request id in a response header and into error meta (SC-002)', async () => {
    const { app, lines } = makeApp();
    close = () => app.close();

    const res = await app.inject({ method: 'GET', url: '/v1/nope' });
    const headerId = res.headers[REQUEST_ID_HEADER];
    expect(headerId).toBeTruthy();
    expect(res.json().meta.requestId).toBe(headerId);
    // The same id is in the log line.
    expect(lines[0]!.requestId).toBe(headerId);
  });

  it('reuses a supplied correlation header end to end', async () => {
    const { app, lines } = makeApp();
    close = () => app.close();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { [REQUEST_ID_HEADER]: 'trace-xyz' },
    });
    expect(res.headers[REQUEST_ID_HEADER]).toBe('trace-xyz');
    expect(lines[0]!.requestId).toBe('trace-xyz');
  });

  it('serves a parseable /metrics surface that increments with traffic', async () => {
    const { app } = makeApp();
    close = () => app.close();

    await app.inject({ method: 'GET', url: '/v1/health' });
    await app.inject({ method: 'GET', url: '/v1/health' });

    const res = await app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.body).toContain('http_requests_total{route="/v1/health",method="GET",status_class="2xx"}');
    expect(res.body).toContain('http_request_duration_seconds');
  });

  it('hides /metrics when METRICS_ENABLED is false (FR-012)', async () => {
    const built = buildAppFull({
      config: loadConfig({ METRICS_ENABLED: 'false' }),
      enableRateLimit: false,
    });
    close = () => built.app.close();
    const res = await built.app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(404);
  });
});
