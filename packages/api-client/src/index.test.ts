import { describe, expect, it } from 'vitest';

import { ApiError, type AuthBridge, createApiClient, isEnvelope, toApiError } from './index.js';

const okJson = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('createApiClient', () => {
  it('builds a typed, /v1-prefixed request URL without touching the network', async () => {
    const seen: string[] = [];
    const client = createApiClient('https://api.example.test/v1', {
      fetch: (request) => {
        seen.push(request.url);
        return Promise.resolve(okJson({ status: 'ok' }));
      },
    });

    await client.GET('/health');

    expect(seen).toEqual(['https://api.example.test/v1/health']);
  });

  it('attaches the bearer token from the auth bridge', async () => {
    const headers: (string | null)[] = [];
    const auth: AuthBridge = { getAccessToken: () => 'tok-123' };
    const client = createApiClient('https://api.example.test/v1', {
      auth,
      fetch: (request) => {
        headers.push(request.headers.get('Authorization'));
        return Promise.resolve(okJson({ data: [] }));
      },
    });

    await client.GET('/me/enrollments');

    expect(headers).toEqual(['Bearer tok-123']);
  });
});

describe('envelope + error helpers', () => {
  it('isEnvelope narrows on a { data } body', () => {
    expect(isEnvelope({ data: [1, 2] })).toBe(true);
    expect(isEnvelope({ meta: {} })).toBe(false);
    expect(isEnvelope(null)).toBe(false);
    expect(isEnvelope('x')).toBe(false);
  });

  it('toApiError extracts code + message from the error envelope', () => {
    const err = toApiError(
      { error: { code: 'not_found', message: 'Course missing' } },
      { status: 404, statusText: 'Not Found' },
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(404);
    expect(err.code).toBe('not_found');
    expect(err.message).toBe('Course missing');
  });

  it('toApiError falls back to statusText when the body is not an envelope', () => {
    const err = toApiError('boom', { status: 500, statusText: 'Server Error' });
    expect(err.code).toBeUndefined();
    expect(err.message).toBe('Server Error');
  });
});
