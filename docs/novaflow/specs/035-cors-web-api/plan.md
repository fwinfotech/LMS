# Implementation Plan: CORS on the Sync-Server for the Browser SPA

**Branch**: `035-cors-web-api` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/035-cors-web-api/spec.md`

## Summary

A real browser-to-API verification pass surfaced that the Fastify sync-server had no CORS handling at
all. Every call the web SPA (`apps/web`) makes carries non-simple custom headers — the dev-auth principal
headers (`x-account-id` / `x-workspace-id` / `x-role`) and, on writes, an `Idempotency-Key` — which force
the browser to issue a CORS preflight (`OPTIONS`) before the real request. With no CORS layer the preflight
hit no matching route and returned `404`, and actual responses carried no `access-control-*` headers, so the
browser refused every cross-origin call: the web app was non-functional against a real server even though the
mocked-transport component tests and a same-origin curl smoke both passed.

This is a small, single-app transport/configuration change. One slice, two stories:

1. **The browser SPA can call the API cross-origin (P1)** — register `@fastify/cors` FIRST in the app builder
   so its generic preflight handler and CORS response headers wrap every route. The config allows the API's
   methods (`GET`/`POST`/`PATCH`/`DELETE`/`OPTIONS`) and exactly the custom request headers the client sends
   (`content-type`, `x-account-id`, `x-workspace-id`, `x-role`, `idempotency-key`, `authorization`), exposes
   the `idempotent-replay` response header to client JS, sets `credentials: false`, and caches preflights for
   a day (`maxAge: 86400`). The preflight now returns a non-error status (not the old 404) with the allowed
   methods/headers, and actual responses echo the resolved origin.
2. **Operators restrict allowed origins in production (P2)** — a pure `resolveOrigin` function decides the
   origin policy: an explicit `origin` in config wins verbatim; else the `CORS_ORIGINS` env var (comma-split,
   trimmed, empties dropped) becomes the allowlist; else `true` (reflect any origin) — the dev/test default
   that lets local development and the test suite work with zero configuration. `buildApp` gains an optional
   `cors` config so the production bootstrap or a test can pass an explicit policy.

**Technical approach**: confined entirely to `apps/sync-server`. Add the `@fastify/cors` dependency, a new
`cors.ts` (the `resolveOrigin` resolver + a `registerCors` plugin-registration helper + the fixed
allowed-headers list and the `CorsConfig` type), and a three-line wiring change in the app builder that calls
`registerCors(app, deps.cors ?? {})` as the first thing after the Fastify instance is created. No package,
schema, migration, route handler, or client code changes. This feature ships **no `*.invariant.test.ts` of
its own** — it is a transport/configuration change with no new graph, tenancy, authorization, idempotency, or
append-only data path. It is covered by a focused 3-test integration suite (`cors.integration.test.ts`) and
rides the full repo gate (Vitest `unit` / `integration` / `invariants` projects).

## Technical Context

**Language/Version**: TypeScript (strict) on Node (sync-server), per the locked stack.

**Primary Dependencies**: Fastify (`buildApp`); **new**: `@fastify/cors` (`^10.0.1`) — the only added
dependency. No domain package, no `@novaflow/*` package is touched.

**Storage**: None. CORS is purely request-time configuration; there is no persisted data, no migration, no
schema change. `resolveOrigin` reads a single env var (`CORS_ORIGINS`) at registration time.

**Testing**: Vitest — `integration` project: `apps/sync-server/src/cors.integration.test.ts` (3 tests):
(1) preflight `OPTIONS /v1/nodes` returns a status `< 300` (not the old 404) with
`Access-Control-Allow-Origin` echoing the origin, `Access-Control-Allow-Methods` containing `POST`, and
`Access-Control-Allow-Headers` containing `x-account-id` and `idempotency-key`; (2) an actual
`GET /v1/health` reflects the origin and exposes `idempotent-replay`; (3) `resolveOrigin` returns the
explicit allowlist when given one and `true` (reflect) when no env is set — a pure-function check needing no
running server. The change also rides the full gate: `unit` / `integration` / `invariants` projects plus
`typecheck` / `lint` / `build`.

**Target Platform**: Linux/Node sync-server (`apps/sync-server`); the consumer is the modern-browser web SPA
(`apps/web`) served from its own origin (Vite dev server / static host).

**Project Type**: Web application — Fastify API service (`apps/sync-server`). This feature touches only the
service; the web SPA is the beneficiary, not modified here.

**Performance Goals**: No request-path cost beyond the CORS plugin's own header handling. The `maxAge: 86400`
preflight cache lets browsers skip the preflight for a day, reducing preflight chatter.

**Constraints**: `credentials` MUST stay `false` (auth is header-based, not cookie-based) — which is what
makes reflecting any origin in dev safe; CORS MUST be registered FIRST so preflight handling and response
headers wrap every route; the allowed-headers/methods sets are fixed to exactly what the current client and
routes use; a request with no `Origin` (same-origin, curl, server-to-server) is unaffected so the existing
curl smoke keeps working.

**Scale/Scope**: Tiny surface — one new dependency, one new ~40-line module (`cors.ts`), one optional
`AppDeps.cors` field, and a one-call wiring change in the app builder. No new package, no migration, no route.

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS.*

- **VI. Idempotency & exactly-once** — PASS (supporting, not modified). This feature does not add or change an
  idempotent write path, but it is the reason the change exists: every unsafe write carries an
  `Idempotency-Key` request header (a non-simple header that forces the preflight), and the server signals a
  replay via the `idempotent-replay` response header. The CORS config therefore allows `idempotency-key`
  among request headers and **exposes** `idempotent-replay` (`Access-Control-Expose-Headers`) so client JS can
  read whether a write was a replay cross-origin. Without this, the browser would hide the replay signal even
  though the server's exactly-once behavior is unchanged.
- **IX. API & error discipline** — PASS. CORS is registered FIRST in the app builder so its generic preflight
  handler answers `OPTIONS` for every `/v1` route instead of letting it fall through to a 404 — turning a
  silent browser-blocking failure into a correct preflight response. The `/v1` versioning, `{ data, meta }`
  envelope, and existing error mapping are untouched; the only response-shape change is the addition of the
  standard `access-control-*` headers. No route now blank-fails a browser caller at the preflight.
- **X. Clean / hexagonal architecture** — PASS. The CORS concern is isolated in its own module
  (`apps/sync-server/src/cors.ts`): a pure `resolveOrigin(config)` (env-or-reflect resolution, independently
  unit-testable without a server) plus a thin `registerCors(app, config)` that wires `@fastify/cors`. The app
  builder calls one function; no CORS logic leaks into routes or domain packages. Strict TypeScript with a
  small typed `CorsConfig` boundary shape.

Not touched by this feature (no gate impact): **I** Graph integrity & invariants — adds no graph data path, so
it ships no invariant test of its own (see below); **II** Multi-tenancy — no workspace-scoped data read or
written; **III** Authorization — no role/ability check (header auth is unchanged; CORS only governs which
origins the browser permits, not who is authorized); **IV** CRDT correctness; **V** Temporal/append-only;
**VII** Sandbox & egress (CORS is the browser-side same-origin policy, distinct from server egress control);
**VIII** Privacy & E2EE. This feature adds no collaborative ops, no audit/history mutation, no tenant data
path, no untrusted code, and no E2EE-sensitive surface.

**Named safety invariant**: NONE. This feature ships **no `*.invariant.test.ts` of its own** — it is a
transport/configuration change with no new graph, tenancy, authorization, idempotency, or append-only
property to guard. The constitution's invariant-first rule applies to features that touch those data paths;
this one does not create one. Its behavior is covered by the focused 3-test integration suite
`apps/sync-server/src/cors.integration.test.ts` and the full repo gate (Vitest `unit` / `integration` /
`invariants` projects + `typecheck` / `lint` / `build`), which all stayed green on merge.

## Project Structure

### Documentation (this feature)

```text
specs/035-cors-web-api/
├── spec.md              # Feature spec (already authored — authoritative)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ needed: no open research question, no schema change, and the
CORS config shape is captured in the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths from the git diff

```text
apps/sync-server/
├── package.json                          # EDIT: add dependency "@fastify/cors": "^10.0.1"
└── src/
    ├── cors.ts                           # NEW: ALLOWED_HEADERS list; CorsConfig type;
    │                                     #   resolveOrigin(config) (explicit → CORS_ORIGINS → reflect);
    │                                     #   registerCors(app, config) → app.register(@fastify/cors, {...})
    ├── cors.integration.test.ts          # NEW: 3 integration tests (preflight; actual response +
    │                                     #   expose-headers; resolveOrigin resolution)
    └── app.ts                            # EDIT: import { CorsConfig, registerCors }; add optional
                                          #   AppDeps.cors; call registerCors(app, deps.cors ?? {}) FIRST,
                                          #   before request decorators / auth hook / error handler / routes

pnpm-lock.yaml                            # EDIT: lockfile entry for @fastify/cors (generated)
```

**Structure Decision**: Single-service change inside the existing NovaFlow monorepo. No new package is
created. The CORS concern lives in one new module (`apps/sync-server/src/cors.ts`) and is wired by a single
call at the top of the app builder (`apps/sync-server/src/app.ts`); `package.json` and `pnpm-lock.yaml` gain
the one new dependency. Everything else is reuse — no route handler, no client, no schema, no other package
is touched, consistent with Principle X (isolate the concern) and the spec's "confined to `apps/sync-server`"
constraint.

> As-built note: on the original feature commit the wiring lived in `buildApp`; on current `main` the builder
> was refactored into `buildAppFull` (043 observability), and `registerCors(app, deps.cors ?? {})` remains the
> FIRST call after the Fastify instance is created — still ahead of the request decorators, the principal/auth
> hook, the error handler, and route registration, exactly as FR-002 requires.
>
> As-built note (origin resolution): on the original feature commit `resolveOrigin` read
> `process.env.CORS_ORIGINS` directly and did the comma-split/trim/empty-drop inline. A later config-boundary
> refactor (the validated `apps/sync-server/src/config.ts` `loadConfig`) centralized all env access; on current
> `main`, `resolveOrigin` returns the explicit `config.origin` verbatim when present (FR-009) and otherwise
> delegates to `loadConfig().corsOrigins`, whose `parseOrigins` performs exactly the same `CORS_ORIGINS`
> comma-split / trim / empty-drop, returning the allowlist when non-empty else `true` (FR-010, FR-011). The
> resolution *behavior* described in this spec is unchanged; only the location of the env parsing moved.

## Complexity Tracking

No constitutional deviations. This feature adds one well-scoped dependency (`@fastify/cors`, the standard
Fastify CORS plugin), isolates its logic in a single module behind a pure resolver, and introduces no new
package, migration, route, or architectural pattern. The one judgment call — reflecting any origin as the
dev/test default rather than deny-by-default — is documented in the spec's Assumptions and gated to production
via `CORS_ORIGINS`; it is justified by `credentials: false` (no cookies to protect) and by keeping local
development and CI configuration-free. Complexity Tracking is otherwise not applicable.
