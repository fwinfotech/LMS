import createClient, { type Client, type ClientOptions } from 'openapi-fetch';

import type { paths } from './schema.js';

export type ApiClient = Client<paths>;

export type ApiClientOptions = Omit<ClientOptions, 'baseUrl'>;

/**
 * Creates a typed VideoMeet API client.
 *
 * Types come exclusively from the generated `src/schema.ts` (regenerate with
 * `pnpm --filter @repo/conferencing-api-client generate` after API changes) — never write
 * request/response types by hand.
 */
export function createApiClient(baseUrl: string, options: ApiClientOptions = {}): ApiClient {
  return createClient<paths>({ ...options, baseUrl });
}

export type { components, paths } from './schema.js';
