# Tasks: CORS on the Sync-Server for the Browser SPA

**Feature Branch**: `035-cors-web-api`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — feature is BUILT and MERGED; every task is complete.

**Input**: Design documents from `/specs/035-cors-web-api/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED for behavior, but this feature ships **no `*.invariant.test.ts` of its own** — it is a
transport/configuration change with no new graph, tenancy, authorization, idempotency, or append-only data
path to guard with a named safety invariant. Its behavior is proven by a focused 3-test integration suite
(`apps/sync-server/src/cors.integration.test.ts`) and it rides the full repo gate (Vitest `unit` /
`integration` / `invariants` projects). DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset; the
CORS tests need no database.

**Organization**: Tasks are grouped by user story so each can be implemented and tested independently. US1
(the SPA can call the API cross-origin) is the MVP and the headline fix; US2 (operator origin restriction)
layers the production-hardening resolver into the same small change.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the baseline is green and add the one new dependency this feature needs. No new package,
no migration.

- [x] T001 Verify the baseline gate is green before changes: run `pnpm turbo run typecheck lint build` and the
  Vitest `unit` + `integration` + `invariants` projects at repo root, confirming `apps/sync-server` is
  passing (no edits yet).
- [x] T002 Reproduce the verification finding: confirm that against the unmodified server a browser-style
  preflight `OPTIONS /v1/nodes` (with `Origin` + `Access-Control-Request-Method` + custom
  `Access-Control-Request-Headers`) returns the old `404` and that actual responses carry no
  `access-control-*` headers — the cross-origin block the web SPA hits.
- [x] T003 Add the `@fastify/cors` dependency (`^10.0.1`) to `apps/sync-server/package.json` and install,
  updating `pnpm-lock.yaml`. This is the only dependency added by the feature.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Create the isolated CORS module — the pure origin resolver and the plugin-registration helper —
that both user stories depend on. No app wiring or tests until this module exists.

**⚠️ CRITICAL**: The app cannot register CORS (US1) and the origin policy cannot be tested (US2) until
`apps/sync-server/src/cors.ts` exists.

- [x] T004 Create `apps/sync-server/src/cors.ts` with the fixed `ALLOWED_HEADERS` list — `content-type`,
  `x-account-id`, `x-workspace-id`, `x-role`, `idempotency-key`, `authorization` — mirroring exactly the
  request headers every client call carries (which is why they force a preflight). (FR-004.)
- [x] T005 In `apps/sync-server/src/cors.ts`, define the `CorsConfig` type: an optional `origin` that is
  either a boolean (reflect/deny) or an array of allowlisted origin strings. (Spec Key Entities; FR-013.)

**Checkpoint**: The CORS module's header set and config shape exist and typecheck. User stories can begin.

---

## Phase 3: User Story 1 - The browser SPA can call the API cross-origin (Priority: P1) 🎯 MVP

**Goal**: Register `@fastify/cors` FIRST in the app builder so the generic preflight handler and CORS response
headers wrap every route: preflights return the allowed methods + custom headers (not the old 404), actual
responses echo the resolved origin, and `idempotent-replay` is exposed to client JS — with `credentials:
false` and a one-day preflight cache.

**Independent Test**: Issue a preflight `OPTIONS /v1/nodes` with an `Origin`, `Access-Control-Request-Method:
POST`, and `Access-Control-Request-Headers: content-type,x-account-id,idempotency-key`; confirm a status
`< 300` (not 404) with `Access-Control-Allow-Origin` echoing the origin, `Access-Control-Allow-Methods`
including `POST`, and `Access-Control-Allow-Headers` including `x-account-id` and `idempotency-key`. Then
issue an actual `GET /v1/health` with an `Origin` and confirm the response carries
`Access-Control-Allow-Origin` for that origin and `Access-Control-Expose-Headers` includes `idempotent-replay`.

### Tests for User Story 1 ⚠️ (written FIRST, confirmed FAILING before implementation)

- [x] T006 [US1] Add the preflight integration test to `apps/sync-server/src/cors.integration.test.ts`:
  `OPTIONS /v1/nodes` with `origin: http://localhost:4173`, `access-control-request-method: POST`, and
  `access-control-request-headers: content-type,x-account-id,idempotency-key` returns `statusCode < 300` (not
  the old 404), `access-control-allow-origin: http://localhost:4173`, `access-control-allow-headers`
  containing `x-account-id` and `idempotency-key`, and `access-control-allow-methods` containing `POST`.
  (FR-001, FR-003, FR-004, FR-005, SC-001, SC-003.)
- [x] T007 [US1] Add the actual-response integration test to `apps/sync-server/src/cors.integration.test.ts`:
  `GET /v1/health` with `origin: http://localhost:4173` returns `200`, `access-control-allow-origin:
  http://localhost:4173`, and `access-control-expose-headers` containing `idempotent-replay`. (FR-006, FR-007,
  SC-002, SC-004.)

### Implementation for User Story 1

- [x] T008 [US1] In `apps/sync-server/src/cors.ts`, implement `registerCors(app, config)` that registers
  `@fastify/cors` on the Fastify app with: `origin: resolveOrigin(config)`, `methods:
  ['GET','POST','PATCH','DELETE','OPTIONS']` (FR-003), `allowedHeaders: ALLOWED_HEADERS` (FR-004),
  `exposedHeaders: ['idempotent-replay']` (FR-007), `credentials: false` (FR-008), and `maxAge: 86400`
  (FR-012). The plugin's generic preflight handler answers `OPTIONS` for every route (FR-005).
- [x] T009 [US1] Wire CORS into the app builder in `apps/sync-server/src/app.ts`: import `{ CorsConfig,
  registerCors }`, add the optional `cors?: CorsConfig` field to `AppDeps` (FR-013), and call
  `registerCors(app, deps.cors ?? {})` as the FIRST thing after the Fastify instance is created — before the
  request decorators, the principal/auth hook, the error handler, and route registration — so preflight
  handling and CORS headers wrap every route. (FR-001, FR-002.)
- [x] T010 [US1] Run the US1 integration tests (T006–T007) green; confirm the preflight that previously
  returned 404 now returns a non-error CORS response and the actual response reflects the origin.

**Checkpoint**: The web SPA can complete cross-origin reads and writes against the server — the headline fix.
Preflights succeed, the origin is echoed, and `idempotent-replay` is readable by client JS.

---

## Phase 4: User Story 2 - Operators restrict allowed origins in production (Priority: P2)

**Goal**: Resolve the origin policy from config-or-env-or-reflect in a single pure function so a production
operator can lock the API to an allowlist via `CORS_ORIGINS` while dev/test reflects any origin with zero
configuration.

**Independent Test**: Call `resolveOrigin({ origin: ['https://app.example'] })` and confirm it returns exactly
that allowlist; call `resolveOrigin({})` with no `CORS_ORIGINS` set and confirm it returns `true` (reflect) —
proving env-allowlist-wins-else-reflect without booting a server.

### Tests for User Story 2 ⚠️ (written FIRST, confirmed FAILING before implementation)

- [x] T011 [US2] Add the `resolveOrigin` unit assertion to `apps/sync-server/src/cors.integration.test.ts`
  (`resolveOrigin: env allowlist wins, else reflect`): `resolveOrigin({ origin: ['https://app.example'] })`
  equals `['https://app.example']`, and `resolveOrigin({})` (no `CORS_ORIGINS` set in tests) is `true`.
  (FR-009, FR-011, SC-005.)

### Implementation for User Story 2

- [x] T012 [US2] Implement `resolveOrigin(config)` in `apps/sync-server/src/cors.ts`: if `config.origin` is
  defined, return it verbatim (explicit overrides env, FR-009); otherwise resolve from `CORS_ORIGINS` —
  split on commas, trim each entry, and drop empty entries (FR-010) — and a non-empty result is the
  allowlist, else return `true` (reflect any origin) — the dev/test default (FR-011). This handles the
  `CORS_ORIGINS`-set-but-all-blank edge case by falling back to reflect. (As-built: on the feature commit
  this read `process.env.CORS_ORIGINS` inline; on current `main` the same parse lives in the validated config
  boundary — `resolveOrigin` returns explicit `config.origin` else `loadConfig().corsOrigins`, see plan
  As-built note. Behavior is identical.)
- [x] T013 [US2] Run the US2 resolver test (T011) green; confirm explicit allowlist, env allowlist, and the
  reflect default all resolve as specified.

**Checkpoint**: Operators can restrict origins in production via `CORS_ORIGINS`; dev/test reflects any origin
with no configuration. US1 + US2 deliver the complete CORS story in one change.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Final verification and gate.

- [x] T014 Confirm non-browser callers are unaffected: a request with no `Origin` (the existing curl smoke,
  server-to-server) still works — CORS headers only apply to browser cross-origin requests. (Spec Edge Cases.)
- [x] T015 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects, confirming the 3 CORS integration tests pass and the whole repo stays
  green (per the merge commit: 166 unit/integration + 108 invariants).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately. T003 (add `@fastify/cors`) blocks the module's
  `registerCors`.
- **Foundational (Phase 2)**: Depends on Setup. The `cors.ts` module (header list + `CorsConfig`) BLOCKS both
  user stories.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (needs the module + the new dependency).
- **User Story 2 (Phase 4, P2)**: Depends on Foundational; `resolveOrigin` (T012) is also consumed by US1's
  `registerCors` (T008), so the resolver and the registration live in the same module and ship together.
- **Polish (Phase 5)**: Depends on both stories being complete.

### User Story Dependencies

- **US1 (P1)**: Standalone after Foundational. The MVP — unblocks the web SPA.
- **US2 (P2)**: After Foundational. Shares the `cors.ts` module with US1; the resolver feeds US1's
  registration, so the two were built together in one change.

### Within Each / Across Stories

- Tests (T006–T007, T011) were written FIRST and confirmed failing before their implementation tasks.
- The module's pure resolver (T012) and the registration helper (T008) live in the same file; the app wiring
  (T009) comes after the helper exists.
- All three integration tests share one file (`cors.integration.test.ts`), so test tasks were serialized
  against each other rather than run in parallel.

### Parallel Opportunities

- This is a small, single-file-cluster change: `cors.ts`, its one test file, and the `app.ts` wiring. There is
  little to parallelize — the module is built first, then wired, then verified. T001/T002 (baseline check +
  reproduction) are the only genuinely independent setup steps.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: the preflight `OPTIONS /v1/nodes` returns a non-error CORS response and the actual
   response reflects the origin and exposes `idempotent-replay`.
3. Ship — the web SPA can reach the API cross-origin.

### Incremental Delivery

1. Setup + Foundational → CORS module ready.
2. US1 → test independently → ship (browser SPA unblocked, the headline fix).
3. US2 → test independently → ship (operators can restrict origins in production via `CORS_ORIGINS`).

### Named Safety Invariant

NONE of this feature's own. This is a transport/configuration change with no new graph, tenancy,
authorization, idempotency, or append-only data path, so it ships no `*.invariant.test.ts`. Its behavior is
covered by the 3-test integration suite `apps/sync-server/src/cors.integration.test.ts` and the full repo gate
(Vitest `unit` / `integration` / `invariants` projects). The supporting Principle VI relevance —
`idempotent-replay` being exposed and `idempotency-key` being allowed — is asserted by the US1 integration
tests (T006, T007), not by a new invariant.

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature adds ONE dependency (`@fastify/cors`), ONE module (`apps/sync-server/src/cors.ts`), ONE test
  file, and a one-call wiring change in `apps/sync-server/src/app.ts`. NO new package, migration, route, or
  client code.
- `credentials` stays `false` (header auth, not cookies), which is what makes reflecting any origin in dev
  safe; production restricts via `CORS_ORIGINS`.
- All tasks are marked complete `[x]` because the feature is built and merged (commit
  `035-cors-web-api: CORS on the sync-server so the browser SPA can reach the API`).
