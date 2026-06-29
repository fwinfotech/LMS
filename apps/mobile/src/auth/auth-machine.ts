import type { SessionTokens } from './token-store';

/**
 * Auth state machine (slice 202). A pure reducer the AuthProvider (slice 203) drives. The AuthGate
 * switches the navigator on `status`:
 *   loading        — restoring a persisted session at startup (show splash)
 *   authenticating — a login is in flight (AuthStack shows a spinner)
 *   unauthenticated — no session (AuthStack / Login)
 *   mfa_required   — password accepted, awaiting a second factor (MFA screen)
 *   authenticated  — session active (RootTabs)
 *   error          — last login attempt failed (AuthStack shows the message)
 */
export type AuthStatus =
  | 'loading'
  | 'authenticating'
  | 'unauthenticated'
  | 'mfa_required'
  | 'authenticated'
  | 'error';

export interface AuthState {
  status: AuthStatus;
  accessToken: string | null;
  refreshToken: string | null;
  /** Challenge token while status === 'mfa_required'. */
  mfaToken: string | null;
  /** Message while status === 'error'. */
  error: string | null;
}

export const initialAuthState: AuthState = {
  status: 'loading',
  accessToken: null,
  refreshToken: null,
  mfaToken: null,
  error: null,
};

export type AuthAction =
  | { type: 'RESTORED'; tokens: SessionTokens | null }
  | { type: 'LOGIN_STARTED' }
  | { type: 'LOGIN_SUCCEEDED'; tokens: SessionTokens }
  | { type: 'MFA_REQUIRED'; mfaToken: string }
  | { type: 'LOGIN_FAILED'; error: string }
  | { type: 'REFRESHED'; accessToken: string }
  | { type: 'LOGGED_OUT' };

export function authReducer(state: AuthState, action: AuthAction): AuthState {
  switch (action.type) {
    case 'RESTORED':
      return action.tokens === null
        ? { ...initialAuthState, status: 'unauthenticated' }
        : {
            status: 'authenticated',
            accessToken: action.tokens.accessToken,
            refreshToken: action.tokens.refreshToken,
            mfaToken: null,
            error: null,
          };
    case 'LOGIN_STARTED':
      return { ...state, status: 'authenticating', error: null };
    case 'LOGIN_SUCCEEDED':
      return {
        status: 'authenticated',
        accessToken: action.tokens.accessToken,
        refreshToken: action.tokens.refreshToken,
        mfaToken: null,
        error: null,
      };
    case 'MFA_REQUIRED':
      return { ...initialAuthState, status: 'mfa_required', mfaToken: action.mfaToken };
    case 'LOGIN_FAILED':
      return { ...initialAuthState, status: 'error', error: action.error };
    case 'REFRESHED':
      return state.status === 'authenticated'
        ? { ...state, accessToken: action.accessToken }
        : state;
    case 'LOGGED_OUT':
      return { ...initialAuthState, status: 'unauthenticated' };
  }
}
