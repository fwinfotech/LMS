# Feature Specification: CORS on the Sync-Server for the Browser SPA

**Feature Branch**: `035-cors-web-api`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "CORS on the sync-server so the browser SPA can reach the API. Verification
finding: the API had no CORS — a cross-origin request got no `access-control-allow-origin` and the
preflight `OPTIONS /v1/nodes` returned 404, so every browser call from the web app (all carry custom
headers: `x-account-id…`, `Idempotency-Key`, which force a preflight) was blocked. Mocked-transport
component tests and the curl smoke both miss this; only a real browser-to-API check surfaces it."

## User Scenarios & Testing *(mandatory)*

<!--
  The web SPA (apps/web) is served from its own origin (the Vite dev server / a static host) and talks to
  the Fastify sync-server on a different origin. Every request the client makes carries the dev-auth
  principal headers (x-account-id / x-workspace-id / x-role) and, on unsafe writes, an Idempotency-Key.
  Those are non-simple request headers, so the browser issues a CORS preflight (OPTIONS) before the real
  call. The server had no CORS handling: the preflight hit no matching route (404) and real responses
  carried no access-control-* headers, so the browser refused every cross-origin call. This feature
  registers @fastify/cors first in the app so preflight and response headers wrap every route.
-->

### User Story 1 - The browser SPA can call the API cross-origin (Priority: P1)

A workspace member loads the web app from its own origin and the SPA makes its first authenticated call to
the sync-server on another origin. Because the request carries the dev-auth principal headers (and an
`Idempotency-Key` on writes), the browser sends a CORS preflight first. The server must answer that
preflight with the allowed methods and the custom headers the client sends, and must echo the allowed
origin on the actual response — otherwise the browser blocks the call and the app cannot reach the API at
all.

**Why this priority**: This is the headline finding from real browser-to-API verification: without CORS
the entire web app is non-functional against a real server — every read and write is blocked at the
browser before it leaves. Mocked-transport component tests and a same-origin curl smoke both pass while a
real browser fails. This is a hard blocker for the web SPA, not a nicety.

**Independent Test**: Issue a preflight `OPTIONS /v1/nodes` with an `Origin`, an
`Access-Control-Request-Method: POST`, and `Access-Control-Request-Headers` listing the custom headers
(`content-type, x-account-id, idempotency-key`); confirm a non-error status (< 300, not the old 404) with
`Access-Control-Allow-Origin` echoing the origin, `Access-Control-Allow-Methods` including `POST`, and
`Access-Control-Allow-Headers` including `x-account-id` and `idempotency-key`. Then issue an actual
`GET /v1/health` with an `Origin` and confirm the response carries `Access-Control-Allow-Origin` for that
origin.

**Acceptance Scenarios**:

1. **Given** the SPA on origin `http://localhost:4173`, **When** the browser sends a preflight
   `OPTIONS /v1/nodes` with `Access-Control-Request-Method: POST` and
   `Access-Control-Request-Headers: content-type,x-account-id,idempotency-key`, **Then** the server
   responds with a status below 300 (not the old 404), `Access-Control-Allow-Origin: http://localhost:4173`,
   `Access-Control-Allow-Methods` containing `POST`, and `Access-Control-Allow-Headers` containing both
   `x-account-id` and `idempotency-key`.
2. **Given** the SPA on origin `http://localhost:4173`, **When** it makes an actual `GET /v1/health` with
   that `Origin`, **Then** the response is `200` and carries `Access-Control-Allow-Origin: http://localhost:4173`.
3. **Given** a write whose response sets the `idempotent-replay` header, **When** the SPA reads it
   cross-origin, **Then** `Access-Control-Expose-Headers` includes `idempotent-replay` so client JS can
   read it (the header is not hidden by the browser).
4. **Given** a preflight that lists `authorization` among its requested headers (future real auth),
   **When** it is sent, **Then** `Access-Control-Allow-Headers` includes `authorization` so the bearer
   token survives the upgrade from dev-header auth.

---

### User Story 2 - Operators restrict allowed origins in production (Priority: P2)

A self-host operator deploying the sync-server in production wants to restrict which origins may call the
API, rather than reflecting any origin as in development. They set a `CORS_ORIGINS` environment variable to
a comma-separated allowlist; the server then answers CORS only for those origins. With the variable unset
(dev / test), the server reflects whatever origin asks — the permissive default that lets local
development and the test suite work without configuration.

**Why this priority**: P2 because the P1 dev-default already unblocks the web app; origin restriction is
the production-hardening layer on top. It is small (one env var, resolved by one pure function) and ships
in the same change so the production story is not deferred.

**Independent Test**: Call `resolveOrigin({ origin: ['https://app.example'] })` and confirm it returns
exactly that allowlist; call `resolveOrigin({})` with no `CORS_ORIGINS` set and confirm it returns `true`
(reflect any origin). This proves the env-allowlist-wins-else-reflect resolution without booting a server.

**Acceptance Scenarios**:

1. **Given** an explicit `origin` allowlist passed in config (or via `CORS_ORIGINS`), **When** the origin
   is resolved, **Then** that allowlist is used verbatim and no other origin is honored.
2. **Given** no `origin` in config and no `CORS_ORIGINS` env var, **When** the origin is resolved, **Then**
   the result is `true` (reflect any origin) — the development/test default.
3. **Given** a `CORS_ORIGINS` value with surrounding whitespace and empty segments (e.g.
   `" https://a , , https://b "`), **When** it is parsed, **Then** each entry is trimmed and empty
   segments are dropped, yielding `['https://a', 'https://b']`.

---

### Edge Cases

- **Preflight on a route that does not exist** (e.g. a typo path): handled by the CORS layer's generic
  preflight, so it no longer falls through to a 404 the way `OPTIONS /v1/nodes` did before this feature.
- **`CORS_ORIGINS` set but empty / all-blank** (`","` or `" "`): after trim+filter the list is empty, so
  the resolver falls back to reflect (`true`) rather than locking out every origin.
- **A request with no `Origin` header** (same-origin, curl, server-to-server): unaffected — CORS headers
  are only relevant to browser cross-origin requests; non-browser callers and the existing curl smoke keep
  working.
- **Credentialed (cookie) requests**: not supported — `credentials` is `false` because auth is header-based
  (the dev principal headers / future bearer token), not cookie-based; reflecting any origin in dev is safe
  precisely because credentials are off.
- **Cached preflight**: `maxAge` is 86400s, so the browser may cache a preflight result for a day, reducing
  preflight chatter; a config change to allowed methods/headers takes effect for a client after its cached
  preflight expires.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The sync-server MUST register CORS handling (`@fastify/cors`) on the Fastify app so that
  browser cross-origin requests to the API are permitted, including answering the CORS preflight.
- **FR-002**: CORS MUST be registered FIRST in `buildApp`, before request decorators, the auth hook, the
  error handler, and route registration, so preflight handling and CORS response headers wrap every route.
- **FR-003**: The CORS configuration MUST allow the HTTP methods the API uses: `GET`, `POST`, `PATCH`,
  `DELETE`, and `OPTIONS`.
- **FR-004**: The CORS configuration MUST allow the custom request headers every client call carries:
  `content-type`, `x-account-id`, `x-workspace-id`, `x-role`, `idempotency-key`, and `authorization`.
- **FR-005**: The preflight response MUST report the allowed methods and allowed headers so the browser
  permits the follow-up request (including custom headers `x-account-id` and `idempotency-key`).
- **FR-006**: For an actual (non-preflight) cross-origin request with an `Origin`, the response MUST carry
  `Access-Control-Allow-Origin` for the resolved origin.
- **FR-007**: The CORS configuration MUST expose the `idempotent-replay` response header
  (`Access-Control-Expose-Headers`) so client JavaScript can read it on cross-origin responses.
- **FR-008**: `credentials` MUST be `false` (auth is header-based, not cookie-based), which is what permits
  reflecting any origin as the development default.
- **FR-009**: When an explicit `origin` is provided in config, origin resolution MUST use it verbatim
  (allowlist or `true`/`false`), overriding the environment.
- **FR-010**: When no explicit `origin` is provided, origin resolution MUST read the `CORS_ORIGINS`
  environment variable, splitting on commas, trimming each entry, and dropping empty entries; a non-empty
  result becomes the allowlist.
- **FR-011**: When neither an explicit `origin` nor a non-empty `CORS_ORIGINS` is present, origin resolution
  MUST return `true` (reflect any origin) — the development/test default.
- **FR-012**: The CORS configuration MUST set a preflight cache `maxAge` (86400 seconds) so browsers may
  cache preflight results.
- **FR-013**: `buildApp` MUST accept an optional `cors` config so a caller (production server bootstrap,
  tests) can pass an explicit origin policy; absent it, the env-or-reflect default applies.

### Key Entities *(include if feature involves data)*

- **CorsConfig**: the feature's small config shape — an optional `origin` that is either a boolean (reflect
  / deny) or an array of allowlisted origin strings. Resolved by `resolveOrigin` and passed to
  `@fastify/cors`. No persisted data; purely request-time configuration.
- **Allowed headers**: the fixed set of request headers CORS permits — the dev-auth principal headers
  (`x-account-id`, `x-workspace-id`, `x-role`), `idempotency-key`, `content-type`, and `authorization`.
  These mirror exactly the headers the client sends, which is why they force a preflight.
- **Exposed header**: `idempotent-replay` — the single response header surfaced to cross-origin client JS.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A browser preflight `OPTIONS /v1/nodes` returns a non-error status (< 300) instead of the old
  404, in 100% of cases where an `Origin` and `Access-Control-Request-Method` are present.
- **SC-002**: 100% of cross-origin actual responses carry `Access-Control-Allow-Origin` for the resolved
  origin; the web SPA can complete reads and writes against the server from a different origin.
- **SC-003**: The preflight `Access-Control-Allow-Headers` includes both `x-account-id` and
  `idempotency-key`, so the custom-header browser calls (which previously forced a blocked preflight) now
  succeed.
- **SC-004**: `idempotent-replay` appears in `Access-Control-Expose-Headers` on cross-origin responses, so
  the client can read whether a write was an idempotent replay (0% hidden by the browser).
- **SC-005**: Origin resolution returns the explicit/`CORS_ORIGINS` allowlist when present and `true`
  (reflect) when absent, in 100% of cases — verifiable without a running server.

## Assumptions

- Auth at the boundary is header-based in this phase (the dev `x-account-id` / `x-workspace-id` / `x-role`
  stand-in, with `authorization` pre-allowed for the future real bearer token), NOT cookie-based — so
  `credentials` stays `false` and reflecting any origin in dev is safe.
- The dev/test default of reflecting any origin is acceptable for local development and CI; production
  restriction is the operator's responsibility via `CORS_ORIGINS`. Hardening the default to deny-by-default
  is out of scope for this small change.
- The allowed-headers and allowed-methods sets are fixed to exactly what the current client and routes use
  (`GET/POST/PATCH/DELETE/OPTIONS`; the dev principal headers + `idempotency-key` + `content-type` +
  `authorization`); broadening them is out of scope until a route/client needs it.
- `idempotent-replay` is the only response header the client must read cross-origin in this phase; no other
  exposed headers are required yet.
- This feature ships no `*.invariant.test.ts` of its own — it is a transport/configuration change with no
  new graph, tenancy, or authorization data path. It is covered by a focused 3-test integration suite
  (`cors.integration.test.ts`) and rides the full repo gate (Vitest `unit` / `integration` / `invariants`).
- The change is confined to `apps/sync-server`; no package, schema, route handler, or client code changes.
