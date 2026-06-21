import type { paths } from '@repo/conferencing-api-client';

/**
 * In-memory session store for the mobile client (mirrors apps/web's use-auth
 * store). The access token lives in memory only; a later batch can persist the
 * rotating refresh token to the platform secure store (Keychain / Keystore)
 * behind this same seam. Kept as a standalone module (not a hook) so the
 * api-client middleware can read/refresh the token without a React boundary.
 */

type SignInOk = NonNullable<
  paths['/auth/signin']['post']['responses']['200']['content']['application/json']
>;
export type AuthAccount = NonNullable<SignInOk['account']>;
export type AuthMembership = NonNullable<SignInOk['membership']>;

export interface AuthSession {
  accessToken: string;
  refreshToken: string | null;
  account: AuthAccount;
  membership: AuthMembership | null;
}

let session: AuthSession | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function getSession(): AuthSession | null {
  return session;
}

export function getAccessToken(): string | null {
  return session?.accessToken ?? null;
}

export function getRefreshToken(): string | null {
  return session?.refreshToken ?? null;
}

export function setSession(next: AuthSession): void {
  session = next;
  notify();
}

export function clearSession(): void {
  session = null;
  notify();
}

interface RefreshResult {
  accessToken?: string | undefined;
  refreshToken?: string | null | undefined;
  account?: AuthAccount | undefined;
  membership?: AuthMembership | null | undefined;
}

/** Applies a /auth/refresh result onto the existing session (used by the client). */
export function applyRefresh(result: RefreshResult): void {
  if (result.accessToken === undefined || result.account === undefined) {
    clearSession();
    return;
  }
  session = {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken ?? null,
    account: result.account,
    membership: result.membership ?? null,
  };
  notify();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
