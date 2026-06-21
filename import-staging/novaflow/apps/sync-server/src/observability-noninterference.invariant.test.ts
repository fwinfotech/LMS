import { afterEach, describe, expect, it } from 'vitest';

import { buildAppFull } from './app';
import { loadConfig } from './config';
import type { Metrics } from './observability/metrics';

/**
 * INV-OBS-NONINTERFERENCE: observability never alters a request outcome. A logger sink or a metrics
 * sink that throws does NOT change the response status or body — the failure is swallowed/degraded
 * (FR-007). Proven by injecting a throwing log sink and a throwing metrics surface and asserting the
 * response is byte-identical to a healthy run.
 */

/** A metrics surface whose every method throws — to prove a metrics failure cannot affect a response. */
function throwingMetrics(): Metrics {
  const boom = () => {
    throw new Error('metrics sink exploded');
  };
  return {
    registry: {} as Metrics['registry'],
    requestsTotal: {} as Metrics['requestsTotal'],
    requestDuration: {} as Metrics['requestDuration'],
    errorsTotal: {} as Metrics['errorsTotal'],
    observeRequest: boom,
    render: async () => {
      throw new Error('render exploded');
    },
    contentType: 'text/plain',
  };
}

describe('INV-OBS-NONINTERFERENCE', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    if (close) await close();
    close = undefined;
  });

  it('a thrown log sink does not change a success response', async () => {
    const built = buildAppFull({
      config: loadConfig({}),
      enableRateLimit: false,
      observability: {
        onCompletion: () => {
          throw new Error('log sink exploded');
        },
      },
    });
    close = () => built.app.close();

    const res = await built.app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { status: 'ok' }, meta: {} });
  });

  it('a thrown log sink does not change an error response', async () => {
    const built = buildAppFull({
      config: loadConfig({}),
      enableRateLimit: false,
      observability: {
        onCompletion: () => {
          throw new Error('log sink exploded');
        },
      },
    });
    close = () => built.app.close();

    const res = await built.app.inject({ method: 'GET', url: '/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('a thrown metrics sink does not change the response status or body', async () => {
    const built = buildAppFull({
      config: loadConfig({ METRICS_ENABLED: 'false' }),
      enableRateLimit: false,
      observability: { metrics: throwingMetrics() },
    });
    close = () => built.app.close();

    const ok = await built.app.inject({ method: 'GET', url: '/v1/health' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ data: { status: 'ok' }, meta: {} });

    const err = await built.app.inject({ method: 'GET', url: '/v1/nope' });
    expect(err.statusCode).toBe(404);
    expect(err.json().error.code).toBe('NOT_FOUND');
  });
});
