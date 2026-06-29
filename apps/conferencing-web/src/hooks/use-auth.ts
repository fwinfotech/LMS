import type { paths } from '@repo/conferencing-api-client';
import { createApiClient } from '@repo/conferencing-api-client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { toApiRequestError } from '../lib/api-error';

/**
 * T039 — web auth foundation. Access token lives in memory only (never
 * persisted); the rotating refresh token rides the httpOnly cookie set by
 * the API (body value kept in memory as the documented fallback). A 401 on
 * any non-auth request triggers one refresh-then-retry pass.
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

export function setSession(next: AuthSession): void {
  session = next;
  notify();
}

export function clearSession(): void {
  session = null;
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const envBaseUrl: unknown = import.meta.env.VITE_API_URL;
/**
 * Base URL for ALL conferencing API + bridge calls. A `let` (live binding) because in the UNIFIED Lumen
 * shell the host injects the real origin at runtime via {@link setConferencingApiBaseUrl} — conferencing
 * is served under `<host>/v1/conferencing/*`, which conferencing-web's own build-time `VITE_API_URL`
 * cannot know (review H4). Standalone it stays the env/localhost default. Importers read it live.
 */
export let apiBaseUrl: string =
  typeof envBaseUrl === 'string' && envBaseUrl !== '' ? envBaseUrl : 'http://localhost:3000';

/** Bare client used for the refresh call itself (no retry recursion). Recreated on a base-URL change. */
let refreshClient = createApiClient(apiBaseUrl, {
  credentials: 'include',
});

/**
 * Point every conferencing client + bridge call at a runtime base URL. The unified host (apps/web) calls
 * this once at startup with `<its API origin>/v1/conferencing` so the folded screens authenticate and
 * fetch against the unified API instead of the standalone VideoMeet origin (review H4). No-op-safe to call
 * repeatedly. Must run before the first conferencing request (the host does so before bridgeSignIn).
 */
export function setConferencingApiBaseUrl(url: string): void {
  apiBaseUrl = url;
  refreshClient = createApiClient(apiBaseUrl, { credentials: 'include' });
  apiClient = createApiClient(apiBaseUrl, { credentials: 'include', fetch: authedFetch });
}

async function tryRefresh(): Promise<boolean> {
  const current = session;
  if (current === null) return false;
  const { data, error } = await refreshClient.POST('/auth/refresh', {
    body: current.refreshToken !== null ? { refreshToken: current.refreshToken } : {},
  });
  if (error !== undefined || data === undefined) {
    clearSession();
    return false;
  }
  setSession({
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    account: data.account,
    membership: data.membership,
  });
  return true;
}

function isAuthPath(url: string): boolean {
  // Base-prefix-agnostic: under the unified host the path is `/v1/conferencing/auth/...`, standalone it is
  // `/auth/...` (review H4 — a leading-anchored check broke once the base gained the /v1/conferencing prefix).
  const { pathname } = new URL(url);
  return pathname.includes('/auth/') || pathname.includes('/guest/');
}

/** True only for the guard's stale-access-token 401 (code INVALID_TOKEN). */
async function isStaleTokenResponse(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  try {
    const body: unknown = await response.clone().json();
    return (
      typeof body === 'object' &&
      body !== null &&
      'code' in body &&
      (body as { code: unknown }).code === 'INVALID_TOKEN'
    );
  } catch {
    return false;
  }
}

/**
 * Typed client for every web surface: attaches the bearer token and, on a
 * stale-access-token 401 outside the auth endpoints, refreshes once and
 * retries. Other 401s (e.g. INVALID_MFA_CODE) pass through untouched.
 */
async function authedFetch(request: Request): Promise<Response> {
  if (session !== null) {
    request.headers.set('Authorization', `Bearer ${session.accessToken}`);
  }
  const retry = request.clone();
  const response = await fetch(request);
  if (isAuthPath(request.url) || session === null || !(await isStaleTokenResponse(response))) {
    return response;
  }
  const refreshed = await tryRefresh();
  if (!refreshed) return response;
  retry.headers.set('Authorization', `Bearer ${session.accessToken}`);
  return fetch(retry);
}

// `let` (live binding) so setConferencingApiBaseUrl() can repoint it at the unified host (review H4).
export let apiClient = createApiClient(apiBaseUrl, { credentials: 'include', fetch: authedFetch });

/** Reactive view of the in-memory session. */
export function useAuth(): {
  session: AuthSession | null;
  signedIn: boolean;
} {
  const current = useSyncExternalStore(subscribe, getSession, getSession);
  return { session: current, signedIn: current !== null };
}

export type SignInResult = { status: 'ok' } | { status: 'mfa_required'; mfaToken: string };

/** Password step of sign-in; MFA-enrolled accounts get an `mfa_required` branch. */
export function useSignIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { email: string; password: string }): Promise<SignInResult> => {
      const { data, error, response } = await apiClient.POST('/auth/signin', {
        body: input,
      });
      if (error !== undefined || data === undefined) {
        throw toApiRequestError(error, response);
      }
      if (data.status === 'mfa_required') {
        return { status: 'mfa_required', mfaToken: data.mfaToken ?? '' };
      }
      if (data.accessToken === undefined || data.account === undefined) {
        throw new Error('Malformed sign-in response');
      }
      setSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken ?? null,
        account: data.account,
        membership: data.membership ?? null,
      });
      return { status: 'ok' };
    },
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

/** Second factor: completes sign-in with a TOTP code or one recovery code. */
export function useMfaChallenge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      mfaToken: string;
      code?: string;
      recoveryCode?: string;
    }): Promise<void> => {
      const body: {
        mfaToken: string;
        code?: string;
        recoveryCode?: string;
      } = { mfaToken: input.mfaToken };
      if (input.code !== undefined) body.code = input.code;
      if (input.recoveryCode !== undefined) body.recoveryCode = input.recoveryCode;
      const { data, error, response } = await apiClient.POST('/auth/mfa/challenge', { body });
      if (error !== undefined || data === undefined) {
        throw toApiRequestError(error, response);
      }
      if (data.accessToken === undefined || data.account === undefined) {
        throw new Error('Malformed challenge response');
      }
      setSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken ?? null,
        account: data.account,
        membership: data.membership ?? null,
      });
    },
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

/** Ends the session server-side and clears the in-memory state. */
export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<void> => {
      await apiClient.POST('/auth/signout');
      clearSession();
    },
    onSuccess: () => queryClient.clear(),
  });
}
