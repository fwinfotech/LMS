import { createApiClient } from '@repo/api-client';
import { toApiRequestError, isForbidden, isConflict } from '../lib/api-error';

/**
 * The generated client (consumed via @repo/api-client, Article XIX) builds a
 * typed request that openapi-fetch issues through global `fetch` in the RN
 * runtime, and the boundary error helpers classify the binding envelope.
 */
describe('api-client + error boundary', () => {
  it('builds a typed GET /health request through global fetch', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method =
        (typeof input === 'object' && 'method' in input
          ? input.method
          : init?.method) ?? 'GET';
      calls.push({ url, method });
      return new Response(
        JSON.stringify({ status: 'ok', time: '2026-01-01T00:00:00.000Z' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const client = createApiClient('http://localhost:3000', {
      fetch: mockFetch,
    });
    const { data, error } = await client.GET('/health');

    expect(error).toBeUndefined();
    expect(data).toEqual({ status: 'ok', time: '2026-01-01T00:00:00.000Z' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://localhost:3000/health');
    expect(calls[0]?.method).toBe('GET');
  });

  it('classifies a 403/409 binding envelope (default-deny + conflict)', () => {
    const forbidden = toApiRequestError(
      { statusCode: 403, code: 'FORBIDDEN' },
      new Response(null, { status: 403 }),
    );
    expect(isForbidden(forbidden)).toBe(true);
    expect(isConflict(forbidden)).toBe(false);
    expect(forbidden.envelope.code).toBe('FORBIDDEN');

    const conflict = toApiRequestError(
      { statusCode: 409, code: 'INVALID_TRANSITION' },
      new Response(null, { status: 409 }),
    );
    expect(isConflict(conflict)).toBe(true);
    expect(conflict.envelope.code).toBe('INVALID_TRANSITION');
  });
});
