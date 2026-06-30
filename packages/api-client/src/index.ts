import createClient, { type Client, type ClientOptions } from 'openapi-fetch';

import type { paths } from './schema.js';

/**
 * The typed Lumen LMS API client. Paths, path/query params and request bodies are typed from the
 * committed OpenAPI contract (`openapi.json` → generated `schema.ts`). Response bodies are NOT typed
 * by the contract (the NestJS controllers don't declare response schemas, so the generator emits
 * `content?: never`); consumers parse the `{ data, meta }` envelope via the mappers layer.
 */
export type ApiClient = Client<paths>;

/** openapi-fetch invokes the client `fetch` with a fully-built `Request`. */
export type FetchLike = (request: Request) => Promise<Response>;

/**
 * Session bridge the client uses to authenticate requests. The app supplies a keychain-backed
 * implementation (slice 202); this package stays infrastructure-free and unit-testable with fakes.
 */
export interface AuthBridge {
  /** Current access token, or null when signed out. */
  getAccessToken(): string | null;
  /** Org/tenant id to send as `X-Org-Id`, or null. Derived from token claims (slice 201). */
  getOrgId?(): string | null;
  /** Attempt a token refresh; resolve `true` when a fresh access token is available afterwards. */
  refresh?(): Promise<boolean>;
}

export interface CreateApiClientOptions {
  /** Session bridge; when present, requests carry `Authorization`/`X-Org-Id` and auto-refresh on 401. */
  auth?: AuthBridge;
  /** Base fetch (inject for tests / a custom RN transport). Defaults to the global `fetch`. */
  fetch?: FetchLike;
  /** Static default headers merged into every request. */
  headers?: Record<string, string>;
}

const AUTHORIZATION = 'Authorization';
const ORG_HEADER = 'X-Org-Id';

/**
 * Returns a copy of `request` with auth/org headers applied from the bridge. `Authorization` is
 * REMOVED when signed out, so a stale token can never leak onto a later request.
 */
function withAuth(request: Request, auth: AuthBridge): Request {
  const headers = new Headers(request.headers);
  const token = auth.getAccessToken();
  if (token !== null && token !== '') headers.set(AUTHORIZATION, `Bearer ${token}`);
  else headers.delete(AUTHORIZATION);
  const orgId = auth.getOrgId?.() ?? null;
  if (orgId !== null && orgId !== '') headers.set(ORG_HEADER, orgId);
  return new Request(request, { headers });
}

/**
 * Wraps `baseFetch` so every request is authenticated and a single 401 triggers exactly one
 * refresh-and-retry. No retry loop is structurally possible: the retry calls `baseFetch` directly,
 * never re-entering this wrapper.
 */
export function makeAuthFetch(baseFetch: FetchLike, auth: AuthBridge): FetchLike {
  return async (request) => {
    const first = withAuth(request, auth);
    const retryable = first.clone(); // capture the body before the first send consumes it
    const res = await baseFetch(first);
    if (res.status !== 401 || auth.refresh === undefined) return res;
    const refreshed = await auth.refresh();
    if (!refreshed) return res;
    return baseFetch(withAuth(retryable, auth));
  };
}

/**
 * Creates the typed LMS client. `baseUrl` MUST include the `/v1` prefix — the OpenAPI paths are
 * prefix-relative (e.g. `/me/enrollments`, served at `/v1/me/enrollments`).
 */
export function createApiClient(baseUrl: string, options: CreateApiClientOptions = {}): ApiClient {
  const base: FetchLike = options.fetch ?? ((request) => fetch(request));
  const fetchImpl = options.auth ? makeAuthFetch(base, options.auth) : base;
  const clientOptions: ClientOptions = { baseUrl, fetch: fetchImpl };
  if (options.headers) clientOptions.headers = options.headers;
  return createClient<paths>(clientOptions);
}

// ---- Envelope + error helpers -----------------------------------------------------------------
// Success bodies are `{ data, meta }`; error bodies are `{ error: { code, message } }`.

export interface Envelope<T> {
  data: T;
  meta?: unknown;
}

export interface ErrorEnvelope {
  error: { code?: string; message?: string };
}

/** Narrowing guard for the success envelope. */
export function isEnvelope<T = unknown>(body: unknown): body is Envelope<T> {
  return typeof body === 'object' && body !== null && 'data' in body;
}

/** A normalized API error carrying the HTTP status and the server error code (when present). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Builds an `ApiError` from an openapi-fetch error body + response (best-effort code/message). */
export function toApiError(
  errorBody: unknown,
  response: Pick<Response, 'status' | 'statusText'>,
): ApiError {
  let code: string | undefined;
  let message: string | undefined;
  if (typeof errorBody === 'object' && errorBody !== null && 'error' in errorBody) {
    const e = (errorBody as ErrorEnvelope).error;
    if (e !== null && typeof e === 'object') {
      code = typeof e.code === 'string' ? e.code : undefined;
      message = typeof e.message === 'string' ? e.message : undefined;
    }
  }
  return new ApiError(
    response.status,
    code,
    message ?? response.statusText ?? `HTTP ${response.status}`,
  );
}

export type { components, paths } from './schema.js';
