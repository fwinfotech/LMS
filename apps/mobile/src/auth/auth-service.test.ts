import { describe, expect, it } from 'vitest';

import { type AuthApi, type LoginOutcome, performLogin, performRefresh } from './auth-service';
import { createMemoryTokenStore } from './token-store';

const api = (overrides: Partial<AuthApi>): AuthApi => ({
  login: async () => ({ kind: 'error', message: 'unset' }) as LoginOutcome,
  refresh: async () => null,
  ...overrides,
});

describe('performLogin', () => {
  it('persists tokens and returns LOGIN_SUCCEEDED on success', async () => {
    const store = createMemoryTokenStore();
    const action = await performLogin(
      api({
        login: async () => ({ kind: 'success', tokens: { accessToken: 'a', refreshToken: 'r' } }),
      }),
      store,
      'e@x.io',
      'pw',
    );
    expect(action).toEqual({
      type: 'LOGIN_SUCCEEDED',
      tokens: { accessToken: 'a', refreshToken: 'r' },
    });
    expect(await store.load()).toEqual({ accessToken: 'a', refreshToken: 'r' });
  });

  it('returns MFA_REQUIRED without persisting tokens', async () => {
    const store = createMemoryTokenStore();
    const action = await performLogin(
      api({ login: async () => ({ kind: 'mfa', mfaToken: 'chal' }) }),
      store,
      'e@x.io',
      'pw',
    );
    expect(action).toEqual({ type: 'MFA_REQUIRED', mfaToken: 'chal' });
    expect(await store.load()).toBeNull();
  });

  it('maps an outcome error and a thrown error to LOGIN_FAILED', async () => {
    const store = createMemoryTokenStore();
    expect(
      await performLogin(
        api({ login: async () => ({ kind: 'error', message: 'bad creds' }) }),
        store,
        'e',
        'p',
      ),
    ).toEqual({ type: 'LOGIN_FAILED', error: 'bad creds' });
    expect(
      await performLogin(
        api({
          login: async () => {
            throw new Error('network down');
          },
        }),
        store,
        'e',
        'p',
      ),
    ).toEqual({ type: 'LOGIN_FAILED', error: 'network down' });
  });
});

describe('performRefresh', () => {
  it('persists the rotated pair and returns the new access token', async () => {
    const store = createMemoryTokenStore({ accessToken: 'old', refreshToken: 'r' });
    const token = await performRefresh(api({ refresh: async () => 'fresh' }), store, 'r');
    expect(token).toBe('fresh');
    expect(await store.load()).toEqual({ accessToken: 'fresh', refreshToken: 'r' });
  });

  it('returns null (and does not persist) without a refresh token', async () => {
    const store = createMemoryTokenStore();
    expect(await performRefresh(api({}), store, null)).toBeNull();
    expect(await store.load()).toBeNull();
  });

  it('returns null when the server rejects the refresh', async () => {
    const store = createMemoryTokenStore({ accessToken: 'old', refreshToken: 'r' });
    expect(await performRefresh(api({ refresh: async () => null }), store, 'r')).toBeNull();
  });
});
