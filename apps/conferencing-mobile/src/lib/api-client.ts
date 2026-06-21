import type { paths } from '@repo/conferencing-api-client';
import { createApiClient } from '@repo/conferencing-api-client';

import {
  applyRefresh,
  clearSession,
  getAccessToken,
  getRefreshToken,
} from '../context/session-store';
import { apiBaseUrl } from './app-config';

/**
 * The single typed API client for every mobile surface (Article XIX — the app
 * consumes @repo/conferencing-api-client ONLY; no hand-written request/response types).
 *
 * Mirrors apps/web's hooks/use-auth client: openapi-fetch works in React
 * Native via the global `fetch`. The middleware attaches the in-memory bearer
 * token and, on a stale-access-token 401 outside the auth endpoints, refreshes
 * once and retries. Other 401s (e.g. INVALID_MFA_CODE) pass through untouched.
 */

function isAuthPath(url: string): boolean {
  const { pathname } = new URL(url);
  return pathname.startsWith('/auth/') || pathname.startsWith('/guest/');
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

/** Bare client used for the refresh call itself (no retry recursion). */
const refreshClient = createApiClient(apiBaseUrl, {
  credentials: 'include',
});

async function tryRefresh(): Promise<boolean> {
  const refreshToken = getRefreshToken();
  const { data, error } = await refreshClient.POST('/auth/refresh', {
    body: refreshToken !== null ? { refreshToken } : {},
  });
  if (error !== undefined || data === undefined) {
    clearSession();
    return false;
  }
  applyRefresh({
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    account: data.account,
    membership: data.membership,
  });
  return true;
}

export const apiClient = createApiClient(apiBaseUrl, {
  credentials: 'include',
  fetch: async (request: Request): Promise<Response> => {
    const token = getAccessToken();
    if (token !== null) {
      request.headers.set('Authorization', `Bearer ${token}`);
    }
    const retry = request.clone();
    const response = await fetch(request);
    if (isAuthPath(request.url) || token === null || !(await isStaleTokenResponse(response))) {
      return response;
    }
    const refreshed = await tryRefresh();
    if (!refreshed) return response;
    const fresh = getAccessToken();
    if (fresh !== null) {
      retry.headers.set('Authorization', `Bearer ${fresh}`);
    }
    return fetch(retry);
  },
});

export type ApiPaths = paths;
