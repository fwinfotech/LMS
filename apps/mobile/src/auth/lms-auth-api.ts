import { getConfig } from '../lib/config';
import type { AuthApi, LoginOutcome } from './auth-service';

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface AuthResponseBody {
  data?: { accessToken?: string; refreshToken?: string };
  error?: { message?: string };
}

/**
 * Concrete AuthApi (slice 203) over the LMS auth endpoints. Login posts `{ email, password }` with the
 * bootstrap `X-Org-Id` (pre-token); refresh exchanges the refresh token for a new access token. The
 * refresh-token may arrive in the body or as an httpOnly cookie depending on the server — when absent
 * the session simply can't silently refresh (the user re-signs-in). Inject `fetch` for tests.
 */
export function createLmsAuthApi(deps: { fetch?: FetchFn } = {}): AuthApi {
  const doFetch: FetchFn = deps.fetch ?? ((input, init) => fetch(input, init));

  return {
    login: async (email, password): Promise<LoginOutcome> => {
      const { apiBaseUrl, loginOrgId } = getConfig();
      const res = await doFetch(`${apiBaseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Org-Id': loginOrgId },
        body: JSON.stringify({ email, password }),
      });
      const body = (await res.json().catch(() => ({}))) as AuthResponseBody;
      if (!res.ok) {
        return { kind: 'error', message: body.error?.message ?? `Sign-in failed (${res.status})` };
      }
      const accessToken = body.data?.accessToken;
      if (typeof accessToken !== 'string' || accessToken.length === 0) {
        return { kind: 'error', message: 'No access token in the response' };
      }
      return {
        kind: 'success',
        tokens: {
          accessToken,
          refreshToken: typeof body.data?.refreshToken === 'string' ? body.data.refreshToken : null,
        },
      };
    },

    refresh: async (refreshToken): Promise<string | null> => {
      const { apiBaseUrl } = getConfig();
      const res = await doFetch(`${apiBaseUrl}/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return null;
      const body = (await res.json().catch(() => ({}))) as AuthResponseBody;
      return typeof body.data?.accessToken === 'string' ? body.data.accessToken : null;
    },
  };
}
