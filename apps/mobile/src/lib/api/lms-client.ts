import { type ApiClient, type AuthBridge, createApiClient } from '@repo/api-client';

import { getConfig } from '../config';

/** Builds the typed LMS client bound to the configured base URL and the session auth bridge. */
export function buildApiClient(auth: AuthBridge): ApiClient {
  return createApiClient(getConfig().apiBaseUrl, { auth });
}

/**
 * Origin without the `/v1` suffix, for the legacy offline fetchers (lib/api.ts) that build
 * `${origin}/v1/...` themselves. Keeps a single source of truth for the host.
 */
export function getApiOrigin(): string {
  return getConfig().apiBaseUrl.replace(/\/v1\/?$/, '');
}
