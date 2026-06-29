import type { AuthAction } from './auth-machine';
import type { SessionTokens, TokenStore } from './token-store';

/**
 * Login/refresh orchestration (slice 202) — pure over an injected `AuthApi` port and a `TokenStore`,
 * so the "persist on success, surface MFA/errors" behaviour is unit-testable without the network. The
 * concrete `AuthApi` (api-client + config) is wired in slice 203.
 */
export type LoginOutcome =
  | { kind: 'success'; tokens: SessionTokens }
  | { kind: 'mfa'; mfaToken: string }
  | { kind: 'error'; message: string };

export interface AuthApi {
  login(email: string, password: string): Promise<LoginOutcome>;
  /** Exchange a refresh token for a fresh access token, or null when refresh fails. */
  refresh(refreshToken: string): Promise<string | null>;
}

/** Runs a login attempt, persisting tokens on success, and returns the action to dispatch. */
export async function performLogin(
  api: AuthApi,
  store: TokenStore,
  email: string,
  password: string,
): Promise<AuthAction> {
  let outcome: LoginOutcome;
  try {
    outcome = await api.login(email, password);
  } catch (err) {
    return { type: 'LOGIN_FAILED', error: messageOf(err) };
  }
  switch (outcome.kind) {
    case 'success':
      await store.save(outcome.tokens);
      return { type: 'LOGIN_SUCCEEDED', tokens: outcome.tokens };
    case 'mfa':
      return { type: 'MFA_REQUIRED', mfaToken: outcome.mfaToken };
    case 'error':
      return { type: 'LOGIN_FAILED', error: outcome.message };
  }
}

/**
 * Refreshes the access token and persists the rotated pair. Returns the new access token, or null when
 * refresh is impossible (no refresh token / server rejected it) — the caller then signs out.
 */
export async function performRefresh(
  api: AuthApi,
  store: TokenStore,
  refreshToken: string | null,
): Promise<string | null> {
  if (refreshToken === null) return null;
  let accessToken: string | null;
  try {
    accessToken = await api.refresh(refreshToken);
  } catch {
    return null;
  }
  if (accessToken === null) return null;
  await store.save({ accessToken, refreshToken });
  return accessToken;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Sign-in failed';
}
