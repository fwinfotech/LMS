import { describe, expect, it } from 'vitest';

import { authReducer, type AuthState, initialAuthState } from './auth-machine';

const authed: AuthState = {
  status: 'authenticated',
  accessToken: 'a',
  refreshToken: 'r',
  mfaToken: null,
  error: null,
};

describe('authReducer', () => {
  it('RESTORED with tokens → authenticated', () => {
    const s = authReducer(initialAuthState, {
      type: 'RESTORED',
      tokens: { accessToken: 'a', refreshToken: 'r' },
    });
    expect(s).toMatchObject({ status: 'authenticated', accessToken: 'a', refreshToken: 'r' });
  });

  it('RESTORED with null → unauthenticated', () => {
    expect(authReducer(initialAuthState, { type: 'RESTORED', tokens: null }).status).toBe(
      'unauthenticated',
    );
  });

  it('LOGIN_STARTED → authenticating and clears prior error', () => {
    const errored: AuthState = { ...initialAuthState, status: 'error', error: 'bad' };
    const s = authReducer(errored, { type: 'LOGIN_STARTED' });
    expect(s.status).toBe('authenticating');
    expect(s.error).toBeNull();
  });

  it('LOGIN_SUCCEEDED → authenticated with tokens', () => {
    const s = authReducer(initialAuthState, {
      type: 'LOGIN_SUCCEEDED',
      tokens: { accessToken: 'x', refreshToken: null },
    });
    expect(s).toMatchObject({ status: 'authenticated', accessToken: 'x', refreshToken: null });
  });

  it('MFA_REQUIRED → mfa_required carrying the challenge token', () => {
    const s = authReducer(initialAuthState, { type: 'MFA_REQUIRED', mfaToken: 'chal' });
    expect(s.status).toBe('mfa_required');
    expect(s.mfaToken).toBe('chal');
  });

  it('LOGIN_FAILED → error with message', () => {
    const s = authReducer(initialAuthState, { type: 'LOGIN_FAILED', error: 'nope' });
    expect(s.status).toBe('error');
    expect(s.error).toBe('nope');
  });

  it('REFRESHED updates the access token only while authenticated', () => {
    expect(authReducer(authed, { type: 'REFRESHED', accessToken: 'a2' }).accessToken).toBe('a2');
    // ignored when not authenticated
    expect(authReducer(initialAuthState, { type: 'REFRESHED', accessToken: 'a2' }).status).toBe(
      'loading',
    );
  });

  it('LOGGED_OUT → unauthenticated with no tokens', () => {
    const s = authReducer(authed, { type: 'LOGGED_OUT' });
    expect(s.status).toBe('unauthenticated');
    expect(s.accessToken).toBeNull();
    expect(s.refreshToken).toBeNull();
  });
});
