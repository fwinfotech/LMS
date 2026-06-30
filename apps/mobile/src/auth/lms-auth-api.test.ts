import { afterEach, describe, expect, it } from 'vitest';

import { getConfig, resetConfig } from '../lib/config';
import { createLmsAuthApi } from './lms-auth-api';

afterEach(() => {
  resetConfig();
});

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('createLmsAuthApi.login', () => {
  it('returns success tokens and sends X-Org-Id to /auth/login', async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const api = createLmsAuthApi({
      fetch: async (url, init) => {
        calls.push({ url, init });
        return json(200, { data: { accessToken: 'a', refreshToken: 'r' } });
      },
    });

    const out = await api.login('e@x.io', 'pw');

    expect(out).toEqual({ kind: 'success', tokens: { accessToken: 'a', refreshToken: 'r' } });
    expect(calls[0]?.url).toBe(`${getConfig().apiBaseUrl}/auth/login`);
    const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
    expect(headers['X-Org-Id']).toBe(getConfig().loginOrgId);
  });

  it('defaults a missing refresh token to null', async () => {
    const api = createLmsAuthApi({ fetch: async () => json(200, { data: { accessToken: 'a' } }) });
    expect(await api.login('e', 'p')).toEqual({
      kind: 'success',
      tokens: { accessToken: 'a', refreshToken: null },
    });
  });

  it('maps a non-2xx response to an error with the server message', async () => {
    const api = createLmsAuthApi({
      fetch: async () => json(401, { error: { message: 'Bad creds' } }),
    });
    expect(await api.login('e', 'p')).toEqual({ kind: 'error', message: 'Bad creds' });
  });

  it('errors when a 200 lacks an access token', async () => {
    const api = createLmsAuthApi({ fetch: async () => json(200, { data: {} }) });
    expect((await api.login('e', 'p')).kind).toBe('error');
  });
});

describe('createLmsAuthApi.refresh', () => {
  it('returns the rotated access token on success', async () => {
    const api = createLmsAuthApi({
      fetch: async () => json(200, { data: { accessToken: 'fresh' } }),
    });
    expect(await api.refresh('r')).toBe('fresh');
  });

  it('returns null when the server rejects the refresh', async () => {
    const api = createLmsAuthApi({ fetch: async () => json(401, {}) });
    expect(await api.refresh('r')).toBeNull();
  });
});
