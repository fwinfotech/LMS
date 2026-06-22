# Tasks: Graph, NovaQL & CRDT HTTP Routes

**Feature Branch**: `007-sync-rest`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20)

**Input**: Design documents from `/specs/007-sync-rest/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus
integration coverage (Vitest projects `unit` / `integration` / `invariants`). The named safety invariant
guarding this feature is **API-TENANT-SCOPE** — a node created as workspace W is not readable, queryable,
patchable, or deletable as workspace V, end-to-end over HTTP (constitution Principles II & IX). DB-backed
tests skip cleanly when `TEST_DATABASE_URL` is unset.

**Organization**: Tasks are grouped by user story so each story is independently implementable and
testable. US1 (graph CRUD/link/impact over HTTP) is the MVP foundation; US2 (NovaQL query) and US3 (CRDT
doc sync) layer onto the same route module and guard.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.
- This feature is BUILT and merged; every task is checked complete `[x]`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the platform shell and the domain packages this feature wires are baseline-green, and
add the workspace dependencies the route module needs.

- [x] T001 Verify baseline gate is green before changes: `pnpm turbo run typecheck lint build` plus the
  Vitest `unit` + `integration` + `invariants` projects, confirming `apps/sync-server` (003 shell:
  envelope, error handler, idempotency, header principal) and `packages/graph-core` / `packages/novaql` /
  `packages/crdt` (004/005/006) are all passing before any edits.
- [x] T002 [P] Add the three domain workspace deps to `apps/sync-server/package.json`:
  `@novaflow/graph-core`, `@novaflow/novaql`, and `@novaflow/crdt` (alongside the existing
  `@novaflow/database`, `@novaflow/shared-kernel`, `fastify`), and refresh `pnpm-lock.yaml`.
- [x] T003 [P] Read the reuse surfaces (no edits): `GraphService` create/get/update/delete/link/impact and
  `PgNodeRepository`/`PgEdgeRepository` in `packages/graph-core/src`; `NovaqlExecutor.run` + `makeContext`
  in `packages/novaql/src`; `CrdtService.load`/`commit`, `PgOpLogStore.listOps`, `encodeState`, and the
  `Update` type in `packages/crdt/src`; `envelope`/`systemClock`/`UnauthorizedError` in
  `packages/shared-kernel/src`; and 003's `registerErrorHandler` / `registerIdempotency` / principal
  `onRequest` hook in `apps/sync-server/src/{errors,idempotency,app}.ts`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Add the authentication guard and the route-registration wire-up that ALL three user stories
depend on. No story route is reachable until the guard exists and `registerRoutes` is mounted on the app.

**⚠️ CRITICAL**: `requirePrincipal` and the `registerRoutes(app, pool)` wire-up are shared foundation for
US1, US2, and US3.

- [x] T004 Create `apps/sync-server/src/guards.ts` with `requirePrincipal(req: FastifyRequest): Principal`
  — returns `req.principal` when present, otherwise throws `UnauthorizedError('Authentication required')`
  from `@novaflow/shared-kernel` (→ `401` via 003's error handler). This is the single choke point through
  which every route reads the principal (constitution III; dev/test header auth stays swappable). (FR-013.)
- [x] T005 Wire `registerRoutes` into the app in `apps/sync-server/src/app.ts`: import it and call
  `registerRoutes(app, pool)` inside the existing `if (deps.pool) { registerIdempotency(app, pool); ... }`
  branch (after idempotency, before `/v1/health`), so a pool-less app exposes only `/v1/health`. (FR-018.)
- [x] T006 Scaffold `apps/sync-server/src/routes.ts` `registerRoutes(app, pool)`: construct `GraphService`
  (`PgNodeRepository`/`PgEdgeRepository` over the pool), `NovaqlExecutor(pool)`, `PgOpLogStore(pool)`, and
  `CrdtService({ store, snapshotEvery: 50 })`; add the base64 helpers (`b64encode`/`b64decode` → `Update`)
  and the shared `freeform` (`additionalProperties: true`) properties schema fragment.

**Checkpoint**: Guard + route-module scaffold exist and are mounted; user-story routes can be added.

---

## Phase 3: User Story 1 - Drive the graph over HTTP (Priority: P1) 🎯 MVP

**Goal**: Mount `POST/GET/PATCH/DELETE /v1/nodes(/:id)`, `GET /v1/nodes/:id/impact`, and `POST /v1/edges`
in `routes.ts`, each authenticated, workspace-scoped, body-validated, and returning the `{ data, meta }`
envelope.

**Independent Test**: As a member of a seeded workspace, create a `Task` node, read it, patch its status,
link it to another node, read its impact, then soft-delete it and confirm a subsequent read is `404` — all
over HTTP in the standard envelope.

### Tests for User Story 1 ⚠️

- [x] T007 [P] [US1] **NAMED SAFETY INVARIANT** — API-TENANT-SCOPE: create
  `apps/sync-server/src/api-tenant-scope.invariant.test.ts` (`describe.skipIf(!hasTestDb)`). Seed two
  workspaces W and V; create a `Task` node as W; assert as V that `GET /v1/nodes/:id` → `404`, `POST
  /v1/query { query: "tasks()" }` → empty `data.nodes`, `PATCH /v1/nodes/:id` → `404`, `DELETE
  /v1/nodes/:id` → `404`; and assert the same `tasks()` query as W returns the one node. (FR-014, SC-002;
  Principles II & IX.)
- [x] T008 [P] [US1] Add node-lifecycle + edge/impact integration tests to
  `apps/sync-server/src/routes.integration.test.ts`: `401` for an unauthenticated `POST /v1/nodes`; create
  (`201`, type defaults applied e.g. `status: "open"`) → read (`200`) → patch (`status: "done"`) →
  soft-delete (`204`) → read (`404`); link two nodes (`POST /v1/edges` `201`) and assert `GET
  /v1/nodes/:id/impact` lists the linked node upstream. (FR-001–FR-006, FR-013, FR-015, FR-016.)

### Implementation for User Story 1

- [x] T009 [US1] Implement the node routes in `apps/sync-server/src/routes.ts`: `POST /v1/nodes` (body
  schema `required: ['type']`, `additionalProperties: false`, optional `id`/`properties`; `requirePrincipal`
  → `graph.createNode({ workspaceId: p.workspaceId, ... })` → `201` envelope); `GET /v1/nodes/:id` →
  `graph.getNode(p.workspaceId, id)`; `PATCH /v1/nodes/:id` (body `required: ['properties']`) →
  `graph.updateNode(...)`; `DELETE /v1/nodes/:id` → `graph.deleteNode(...)` → `204` no body; `GET
  /v1/nodes/:id/impact` → `graph.impact(...)`. Each returns `envelope(...)` or the `204`. (FR-001–FR-005,
  FR-013, FR-015, FR-016.)
- [x] T010 [US1] Implement `POST /v1/edges` in `apps/sync-server/src/routes.ts`: body schema `required:
  ['from','to','type']`, `additionalProperties: false`, optional `properties`; `requirePrincipal` →
  `graph.linkNodes({ workspaceId: p.workspaceId, from, to, type, properties })` → `201` envelope. Endpoint
  existence + edge-type validity are enforced by the graph service. (FR-006, FR-013, FR-015.)
- [x] T011 [US1] Run the US1 suite (T007–T008) green; confirm the gate stays green.

**Checkpoint**: The graph is fully drivable over `/v1` — create/read/update/delete/link/impact, isolated,
validated, authenticated. MVP shipped.

---

## Phase 4: User Story 2 - Query the graph with NovaQL over HTTP (Priority: P1)

**Goal**: Mount `POST /v1/query` so a member can run a NovaQL query against their workspace, with `me()`
resolving to the calling principal and malformed queries surfacing as `422` `PARSE_ERROR`.

**Independent Test**: As a member of a workspace with `Task` nodes, `POST /v1/query { query: "tasks(filter:
{title: \"A\"})" }` returns exactly the A task in `data.nodes`; a malformed query returns `422`
`PARSE_ERROR`.

### Tests for User Story 2 ⚠️

- [x] T012 [P] [US2] Add NovaQL query tests to `apps/sync-server/src/routes.integration.test.ts`: a
  `tasks(filter: {title: "A"})` query returns exactly the matching task in `data.nodes`; a malformed query
  (`tasks(filter: {` unclosed) returns `422` with `error.code` `PARSE_ERROR` (never `500`). (FR-007, FR-009,
  SC-004.) The API-TENANT-SCOPE invariant (T007) additionally asserts a cross-workspace `tasks()` returns
  an empty node set. (FR-014.)

### Implementation for User Story 2

- [x] T013 [US2] Implement `POST /v1/query` in `apps/sync-server/src/routes.ts`: body schema `required:
  ['query']`, `additionalProperties: false`; `requirePrincipal` → build the query context with
  `makeContext(p.accountId, systemClock)` (so NovaQL `me()` resolves to the caller) → `executor.run(
  p.workspaceId, body.query, ctx)` → `envelope(result)`. A parse failure raised by the executor maps to
  `422` `PARSE_ERROR` through 003's error handler. (FR-007, FR-008, FR-009, FR-013, FR-014.)
- [x] T014 [US2] Run the US2 tests (T012) green; confirm the gate stays green.

**Checkpoint**: The workspace is queryable over `/v1` — `me()`-aware, isolated, and parse-error-safe.

---

## Phase 5: User Story 3 - Sync collaborative documents over HTTP (Priority: P2)

**Goal**: Mount the CRDT document routes — `POST /v1/docs/:docId/ops` (base64 op in), `GET /v1/docs/:docId`
(base64 merged state + `throughSeq`), `GET /v1/docs/:docId/ops?since=N` (base64 ops since a sequence) — so
collaborative clients can commit and catch up on binary Yjs ops over HTTP.

**Independent Test**: Commit a base64 Yjs update via `POST /v1/docs/:docId/ops`, then `GET /v1/docs/:docId`,
decode `state` into a fresh Yjs doc, and confirm the committed content is reproduced exactly.

### Tests for User Story 3 ⚠️

- [x] T015 [P] [US3] Add the CRDT round-trip integration test to
  `apps/sync-server/src/routes.integration.test.ts`: build a Yjs update with the `@novaflow/crdt` helpers
  (`createDoc`/`captureUpdate`/`text`), `POST /v1/docs/:docId/ops` with `{ op: base64(update), clientId:
  "c1" }` (expect `201`), then `GET /v1/docs/:docId`, decode `data.state` from base64, `applyUpdate` it to
  a fresh doc, and assert the text content matches. (FR-010, FR-011, FR-017, SC-005.)

### Implementation for User Story 3

- [x] T016 [US3] Implement `POST /v1/docs/:docId/ops` in `apps/sync-server/src/routes.ts`: body schema
  `required: ['op','clientId']`, `additionalProperties: false`; `requirePrincipal` → `crdt.commit({
  workspaceId: p.workspaceId, docId, op: b64decode(body.op), clientId })` → `201` echoing the stored op with
  its `op` re-encoded base64. (FR-010, FR-013, FR-017.)
- [x] T017 [US3] Implement `GET /v1/docs/:docId` in `apps/sync-server/src/routes.ts`: `requirePrincipal` →
  `crdt.load(docId)` → `envelope({ docId, state: b64encode(encodeState(doc)), throughSeq })`. (FR-011,
  FR-013, FR-017.)
- [x] T018 [US3] Implement `GET /v1/docs/:docId/ops` in `apps/sync-server/src/routes.ts`:
  `requirePrincipal` → coerce `?since` with `Number(...)` guarded by `Number.isFinite` (default `0`) →
  `store.listOps(docId, since)` → `envelope(ops.map(o => ({ ...o, op: b64encode(o.op) })))`. (FR-012,
  FR-013, FR-017.)
- [x] T019 [US3] Run the US3 test (T015) green; confirm the gate stays green.

**Checkpoint**: Collaborative documents sync over `/v1` — ops commit, merged state reloads, and clients
catch up from a known sequence, all binary-safe (base64).

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final verification across all three stories.

- [x] T020 [P] Confirm every route returns the `{ data, meta }` envelope (or the `204`) and every error
  path is a machine-readable envelope through 003's `registerErrorHandler`: `401` (unauthenticated), `404`
  (`NOT_FOUND`, cross-workspace/absent id), `422` (`VALIDATION_FAILED` body / `PARSE_ERROR` query) — never a
  `500` for bad input. (FR-016; Principle IX.)
- [x] T021 Run the full gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects (86 tests green total at merge), and a manual smoke per `/run-app`
  to drive the node/edge/query/doc routes against a live sync-server.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. `requirePrincipal` (T004), the `app.ts` wire-up (T005), and
  the `routes.ts` scaffold (T006) BLOCK every user-story route.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational. The graph routes are the MVP.
- **User Story 2 (Phase 4, P1)**: Depends on Foundational; adds `POST /v1/query` to the same route module.
  Its tests reuse the workspace/header helpers from the US1 integration file.
- **User Story 3 (Phase 5, P2)**: Depends on Foundational; adds the CRDT doc routes to the same module.
- **Polish (Phase 6)**: Depends on all three stories being complete.

### Within Each User Story

- The named invariant (T007) and integration tests (T008, T012, T015) are written FIRST and fail before
  their route implementations.
- Foundational guard + wire-up + scaffold (T004–T006) precede any route handler.
- Within US1, node routes (T009) and the edge route (T010) are independent handlers in the same file.

### Parallel Opportunities

- **Setup**: T002 (`package.json`/lockfile) and T003 (reading reuse surfaces) run in parallel ([P]).
- **US1 tests**: T007 (`api-tenant-scope.invariant.test.ts`) and T008 (`routes.integration.test.ts`) are
  different files — run in parallel ([P]).
- **Cross-story**: US2's `POST /v1/query` and US3's CRDT routes are additive handlers in the same
  `routes.ts`; their *tests* live in separate concerns and the handlers don't depend on each other, but
  edits to `routes.ts` are serialized against each other (one file).

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: graph nodes/edges/impact are drivable over `/v1`, isolated, validated, authenticated.
3. Ship — the sync-server is now the product API, not just a health check.

### Incremental Delivery

1. Setup + Foundational → guard + route module mounted.
2. US1 → graph reachable over HTTP (MVP).
3. US2 → workspace queryable via NovaQL.
4. US3 → collaborative documents synced via CRDT ops.

### Named Safety Invariant

**API-TENANT-SCOPE** — a node created as workspace W is not readable, queryable, patchable, or deletable as
workspace V, proven end-to-end over HTTP by
`apps/sync-server/src/api-tenant-scope.invariant.test.ts` (T007). (Constitution Principles II & IX.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates NO new package, NO migration, NO new persistence, and NO new domain logic — it is
  the HTTP boundary wiring the built 004/005/006 services onto the 003 Fastify platform.
- The only files touched: `apps/sync-server/package.json`, `apps/sync-server/src/{app,guards,routes}.ts`,
  `apps/sync-server/src/{routes.integration,api-tenant-scope.invariant}.test.ts`, and `pnpm-lock.yaml`.
- CRDT ops cross the JSON boundary as base64; clients produce them with the `@novaflow/crdt` adapter.
- DB-backed integration + invariant tests skip cleanly when `TEST_DATABASE_URL` is unset.
