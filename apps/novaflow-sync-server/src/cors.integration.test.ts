import { describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { resolveOrigin } from './cors';

/**
 * CORS so the browser-served SPA can reach the API. Every client call sends custom headers
 * (x-account-id … + Idempotency-Key) which force a preflight; without CORS the browser blocks them.
 */
describe('CORS', () => {
  it('answers the preflight with the allowed methods and custom headers', async () => {
    const app = buildApp();
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/v1/nodes',
      headers: {
        origin: 'http://localhost:4173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type,x-account-id,idempotency-key',
      },
    });
    expect(res.statusCode).toBeLessThan(300); // not the old 404
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:4173');
    const allowHeaders = String(res.headers['access-control-allow-headers']).toLowerCase();
    expect(allowHeaders).toContain('x-account-id');
    expect(allowHeaders).toContain('idempotency-key');
    expect(String(res.headers['access-control-allow-methods'])).toContain('POST');
    await app.close();
  });

  it('reflects the origin and exposes idempotent-replay on actual responses', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/v1/health', headers: { origin: 'http://localhost:4173' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:4173');
    expect(String(res.headers['access-control-expose-headers'])).toContain('idempotent-replay');
    await app.close();
  });

  it('resolveOrigin: env allowlist wins, else reflect', () => {
    expect(resolveOrigin({ origin: ['https://app.example'] })).toEqual(['https://app.example']);
    expect(resolveOrigin({})).toBe(true); // no env set in tests → reflect
  });
});
