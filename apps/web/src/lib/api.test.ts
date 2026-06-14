import { describe, expect, it, vi } from 'vitest';

import { ApiError, createApiFetch } from './api';

const auth = {
  getAccessToken: () => 't',
  refresh: async () => false,
  onUnauthorized: () => undefined,
};

describe('createApiFetch', () => {
  it('attaches the bearer token and returns ok responses', async () => {
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(new Response('{}', { status: 200 })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = createApiFetch('http://x', auth);
    await api('/v1/health');
    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer t');
    vi.unstubAllGlobals();
  });

  it('maps a typed error body to ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: 'CONSENT_REQUIRED', message: 'no' } }), {
            status: 403,
          }),
      ),
    );
    const api = createApiFetch('http://x', auth);
    await expect(api('/v1/x')).rejects.toMatchObject({ status: 403, code: 'CONSENT_REQUIRED' });
    await expect(api('/v1/x')).rejects.toBeInstanceOf(ApiError);
    vi.unstubAllGlobals();
  });
});
