# Tasks: API Platform — Fastify sync-server, error envelope, request context & idempotency

**Feature Branch**: `003-api-platform`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — every task below was performed and merged; checkboxes reflect
the shipped state on `main`.

**Input**: Design documents from `/specs/003-api-platform/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit/integration
coverage (Vitest projects `unit` / `integration` / `invariants`). The named safety invariant guarding this
feature is **EXACTLY-ONCE** — a replayed idempotent `POST` runs the effect once and returns the cached
response; distinct keys each run once (constitution Article VI). It ships as
`apps/sync-server/src/idempotency.invariant.test.ts`. DB-backed tests skip cleanly when `TEST_DATABASE_URL`
is unset.

**Organization**: Tasks are grouped by user story so each slice is independently verifiable. US1 (the response
envelope + error mapping + health + request context) is the platform MVP; US2 (idempotency / exactly-once)
layers on top of it and the database table.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Could run in parallel (different files, no dependencies).
- **[Story]**: Which user story this task belongs to (US1, US2).
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (App Package Scaffold)

**Purpose**: Create the `apps/sync-server` package so the platform code has a home that typechecks, lints,
builds, and runs.

- [x] T001 Create `apps/sync-server/package.json` as `@novaflow/sync-server` (`"type": "module"`,
  `main: ./dist/server.js`) with `fastify ^5.2.0` and workspace deps `@novaflow/database` + `@novaflow/shared-kernel`,
  and scripts `typecheck` (`tsc --noEmit`), `lint` (`eslint src`), `build` (`tsup`), `dev` (`tsx watch
  src/server.ts`), `start` (`node dist/server.js`); resolve `pnpm-lock.yaml`.
- [x] T002 [P] Add `apps/sync-server/tsconfig.json` extending `../../tsconfig.base.json` with
  `types: ["node"]` and `include: ["src"]`.
- [x] T003 [P] Add `apps/sync-server/tsup.config.ts` building `src/server.ts` to ESM (`target: node20`,
  `dts: false`, `clean`, `sourcemap`).

---

## Phase 2: Foundational (Request Context Seam)

**Purpose**: Define the principal type and request decorations that BOTH the error/health story and the
idempotency story read off the request. This is the single swappable authentication seam (constitution
Security requirement).

**⚠️ CRITICAL**: No route or middleware can read tenancy/idempotency context until `context.ts` augments the
Fastify request. This is shared foundation.

- [x] T004 [US1] Create `apps/sync-server/src/context.ts`: the `Principal` interface
  (`{ accountId, workspaceId, role }`) documented as the DEV/TEST auth stand-in that real WebAuthn/SSO (PRD §11)
  will replace behind one seam, plus a `declare module 'fastify'` augmentation adding
  `request.principal: Principal | null` and `request.idempotencyKey: string | null`. (FR-003, FR-004.)

**Checkpoint**: The request carries typed principal + idempotency-key slots. The app factory can be built.

---

## Phase 3: User Story 1 - Every response speaks the envelope, errors included (Priority: P1) 🎯 MVP

**Goal**: A `buildApp(deps)` factory that resolves the request principal from the header stand-in, maps every
error to the `{ error, meta }` envelope (domain → its status, validation → 422, sub-500 → REQUEST_ERROR, else
logged 500), returns the `404` `NOT_FOUND` envelope for unknown routes, and serves `GET /v1/health` in the
success envelope.

**Independent Test**: `buildApp()` (no pool); inject `GET /v1/health` → `{ data: { status: 'ok' }, meta: {} }`;
inject an unknown route → `404` `NOT_FOUND` envelope; throw `NotFoundError('gone', { id: 'x' })` from a test
route → `404` `{ error: { code: 'NOT_FOUND', message: 'gone', details: { id: 'x' } }, meta: {} }`.

### Tests for User Story 1

- [x] T005 [US1] Write `apps/sync-server/src/app.integration.test.ts`: (a) `GET /v1/health` returns `200`
  `{ data: { status: 'ok' }, meta: {} }`; (b) an unknown route returns `404` with `error.code` `NOT_FOUND`;
  (c) a route that throws `NotFoundError('gone', { id: 'x' })` returns `404` with the full
  `{ error: { code, message, details }, meta }` envelope — proving DomainError→status+envelope mapping.
  (FR-005, FR-006, FR-010, SC-001, SC-002.)

### Implementation for User Story 1

- [x] T006 [US1] Create `apps/sync-server/src/errors.ts` exporting `registerErrorHandler(app)`: in
  `setErrorHandler`, map `isDomainError(err)` → `reply.status(err.httpStatus).send(errorEnvelope(err.code,
  err.message, err.details))`; map `err.validation` → `422` `VALIDATION_FAILED` with
  `details.validation`; map `err.statusCode < 500` → that status with `REQUEST_ERROR`; else `req.log.error(err)`
  and `500` `INTERNAL` "Internal server error". Add `setNotFoundHandler` → `404` `NOT_FOUND` "Route not found".
  (FR-006, FR-007, FR-008, FR-009, FR-010; Article IX.)
- [x] T007 [US1] Create `apps/sync-server/src/app.ts` exporting `buildApp(deps)`: construct `Fastify({ logger:
  false })`, `decorateRequest('principal', null)` + `decorateRequest('idempotencyKey', null)`, add the
  `onRequest` hook that resolves `req.principal` from `x-account-id` / `x-workspace-id` / `x-role`
  (`{ accountId, workspaceId, role: role ?? 'member' }` when account+workspace present, else `null`), call
  `registerErrorHandler(app)`, and register `app.get('/v1/health', async () => envelope({ status: 'ok' }))`.
  (FR-001, FR-002, FR-003, FR-004, FR-005, FR-017.)
- [x] T008 [US1] Create `apps/sync-server/src/server.ts`: the process entrypoint — `buildApp({ pool: getPool()
  })` then `.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' })`, logging the address and
  exiting non-zero on listen failure.
- [x] T009 [US1] Run the US1 suite (`app.integration.test.ts`) green and confirm `typecheck`/`lint`/`build`
  pass for the new app package.

**Checkpoint**: The platform app builds and runs; every response is an envelope, bad input never 500s, the
principal is resolved on every request. This is the MVP every later route mounts on.

---

## Phase 4: User Story 2 - Exactly-once for unsafe writes via Idempotency-Key (Priority: P1)

**Goal**: A claim-first idempotency middleware so a `POST` carrying an `Idempotency-Key` runs its effect
exactly once across retries — replaying the cached response on a finalized duplicate and returning `409` while
in-flight — backed by a durable `idempotency_keys` table.

**Independent Test**: Build the app over a test pool, register `POST /effect` that increments a counter; inject
the same key twice → counter `1`, equal bodies, replay carries `idempotent-replay: true`; inject two distinct
keys → counter `2`.

**Depends on**: US1's `buildApp` (the hooks register onto it) and the request-context seam (Phase 2).

### Foundational data for User Story 2

- [x] T010 [US2] Extend `packages/database/src/migrations.ts`: add the `IDEMPOTENCY` DDL
  (`CREATE TABLE IF NOT EXISTS idempotency_keys (workspace_id text, key text, status int DEFAULT 0,
  response jsonb DEFAULT '{}', created timestamptz DEFAULT now(), PRIMARY KEY (workspace_id, key))`) — a mutable,
  NOT-append-only table — and register it in `MIGRATIONS` as `{ name: '0003_idempotency', sql: IDEMPOTENCY }`.
  (FR-016; Article VI; deliberately distinct from the Article V append-only tables.)
- [x] T011 [US2] Extend `packages/database/src/schema.ts`: add `idempotencyKeys: 'idempotency_keys'` to
  `TABLES` and `'idempotency_keys'` to `TRUNCATE_ORDER` so `resetDatabase` truncates it between tests. (FR-016.)

### Tests for User Story 2

- [x] T012 [US2] **NAMED SAFETY INVARIANT** — "EXACTLY-ONCE: idempotent POST replay": write
  `apps/sync-server/src/idempotency.invariant.test.ts` guarded by `describe.skipIf(!hasTestDb)`, using
  `createTestPool` + `applyMigrations` (`beforeAll`), `resetDatabase` (`beforeEach`), `pool.end` (`afterAll`).
  Build an app over the pool with a `POST /effect` that increments a counter and returns `envelope({ count })`;
  assert (a) replaying the same `Idempotency-Key` runs the effect once (counter `1`), returns equal bodies
  `{ data: { count: 1 }, meta: {} }`, and the replay carries `idempotent-replay: true`; (b) two distinct keys
  each run the effect once (counter `2`). (FR-011, FR-012, FR-013, FR-015, SC-003, SC-004; Article VI.)

### Implementation for User Story 2

- [x] T013 [US2] Create `apps/sync-server/src/idempotency.ts` exporting `registerIdempotency(app, pool)`. In a
  `preHandler` hook: no-op unless `POST` with an `idempotency-key` header (taking the first value if an array),
  scope `workspaceId = req.principal?.workspaceId ?? 'global'`, attempt the claim
  `INSERT INTO idempotency_keys (workspace_id, key, status) VALUES ($1,$2,0) ON CONFLICT (workspace_id, key)
  DO NOTHING RETURNING key`; on a won claim set `req.idempotencyKey` and proceed; on a lost claim, `SELECT` the
  row — if `status >= 200` reply with the cached status+`response` and `idempotent-replay: true`, else reply
  `409` `{ error: { code: 'CONFLICT', message: 'Request already in progress' }, meta: {} }` with
  `idempotent-replay: in-progress`. (FR-011, FR-013, FR-014, FR-015.)
- [x] T014 [US2] In the same `idempotency.ts`, add the `onSend` hook: when `req.idempotencyKey` is set, on a
  `2xx` `UPDATE idempotency_keys SET status=$3, response=$4::jsonb WHERE workspace_id=$1 AND key=$2` (storing
  the serialized payload), else `DELETE ... WHERE workspace_id=$1 AND key=$2 AND status=0` to release the claim
  for retry. (FR-012.)
- [x] T015 [US2] Wire idempotency into the factory: in `apps/sync-server/src/app.ts`, call
  `registerIdempotency(app, deps.pool)` only when `deps.pool` is supplied (so envelope/health unit tests can
  build the app with no database). (FR-001, FR-015.)
- [x] T016 [US2] Run the EXACTLY-ONCE invariant (and the full suite) green against `TEST_DATABASE_URL`; confirm
  it skips cleanly when unset.

**Checkpoint**: An idempotent `POST` runs exactly once on replay, returns the cached response, and `409`s an
in-flight duplicate — durable in Postgres, tenancy-scoped per `workspace_id`.

---

## Phase 5: Polish & Gate

**Purpose**: Final verification across both stories.

- [x] T017 Run the full gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` + `integration` +
  `invariants` projects — repository green at 80 tests, including the EXACTLY-ONCE idempotency invariant.
- [x] T018 Merge `003-api-platform` into `main` with `--no-ff`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — the app package scaffold comes first.
- **Foundational (Phase 2)**: Depends on Setup. `context.ts` (request decorations + `Principal`) BLOCKS both
  user stories — every hook reads the principal off the request.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational. `errors.ts` before `app.ts` (the factory
  registers the handler); `app.ts` before `server.ts` (the entrypoint builds the app).
- **User Story 2 (Phase 4, P1)**: Depends on US1's `buildApp` and the context seam, and on the database table
  (T010/T011) before the middleware (T013/T014) before wiring it into the factory (T015).
- **Polish (Phase 5)**: Depends on both stories.

### Within Each User Story

- US1: test (T005) reflects the envelope/error contract; `errors.ts` (T006) → `app.ts` (T007) → `server.ts`
  (T008) → gate (T009).
- US2: migration + schema (T010/T011) → invariant test (T012) → `preHandler` claim/replay (T013) → `onSend`
  finalize/release (T014) → factory wiring (T015) → invariant green (T016).

### Parallel Opportunities

- **Setup**: T002 (`tsconfig.json`) and T003 (`tsup.config.ts`) touch different files — parallel after T001.
- **US2 data**: T010 (`migrations.ts`) and T011 (`schema.ts`) touch different files — parallel.
- **Cross-story**: US1 (envelope/error/health, no DB) and US2's database extension (T010/T011) touch disjoint
  files and could proceed in parallel; the idempotency middleware itself (T013–T015) registers onto the US1
  factory and lands after `app.ts` exists.

---

## Named Safety Invariant

**EXACTLY-ONCE** — a `POST` replayed with the same `Idempotency-Key` produces exactly one effect and returns
the cached response; distinct keys each run once. Proven by the real shipped test
`apps/sync-server/src/idempotency.invariant.test.ts` (constitution Article VI; also exercises Article II
tenancy-scoped key namespacing and Article IX envelope discipline in its assertions).

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates the `apps/sync-server` platform app and adds exactly one database table
  (`idempotency_keys`, migration `0003_idempotency`); it ships only `GET /v1/health` as a concrete route — the
  graph/CRDT/NovaQL routes mount on this app in feature 007.
- The `{ data, meta }` / `{ error, meta }` envelope helpers and the `DomainError` taxonomy are reused unchanged
  from `@novaflow/shared-kernel` (002); this feature only maps and serves them.
- The dev header auth stand-in is isolated behind one principal-resolution seam (the `onRequest` hook +
  `context.ts`) so real WebAuthn/SSO replaces it without touching routes.
- DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset.
