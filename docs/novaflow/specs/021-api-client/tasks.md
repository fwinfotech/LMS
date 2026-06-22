# Tasks: API Client — Typed Transport, Auth/Refresh Bridge & Offline Queue

**Feature Branch**: `021-api-client`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — feature is BUILT and MERGED; every task below was performed
and is marked complete.

**Input**: Design documents from `/specs/021-api-client/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit/
integration coverage (Vitest projects `unit` / `integration` / `invariants`). This feature ships TWO named
safety invariants: **REFRESH-ONCE** (`packages/api-client/src/auth.invariant.test.ts`, constitution
Principles IX) and **IDEMPOTENT-REPLAY** (`packages/api-client/src/offline-queue.invariant.test.ts`,
constitution Principle VI). The production transport is additionally proven against a real `node:http`
socket (`client.integration.test.ts`).

**Organization**: Tasks are grouped by user story so each could be implemented, tested, and shipped
independently. US1 (typed transport + envelope-aware client) is the foundation; US2 (REFRESH-ONCE) and US3
(IDEMPOTENT-REPLAY) layer on the same request pipeline.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffolding)

**Purpose**: Stand up the new framework-agnostic package and confirm the workspace builds it. No server
change, no migration.

- [x] T001 Create the package skeleton: `packages/api-client/package.json` (private ESM `@novaflow/
  api-client`; `typecheck` = `tsc --noEmit`, `lint` = `eslint src`, `build` = `tsup`),
  `packages/api-client/tsconfig.json` (strict TS), and `packages/api-client/tsup.config.ts` (ESM bundle).
- [x] T002 Wire the package into the workspace and confirm `pnpm install` resolves it (`pnpm-lock.yaml`
  updated); confirm the baseline gate (`pnpm turbo run typecheck lint build`) recognizes the new package.
- [x] T003 [P] Author `docs/novaflow-frontend-roadmap.md`: the web+mobile build roadmap and the frontend
  constitution (Articles 1-7), with 021 as this feature's row (typed transport, `{data,meta}` unwrap +
  error map, auth/refresh bridge, workspace context, Idempotency-Key, offline mutation queue).

---

## Phase 2: Foundational (Ports & Shared Types)

**Purpose**: Define the hexagonal boundaries (`Transport`, `AuthProvider`, `KeyValueStore`, `IdGenerator`)
and the wire types that BOTH the client and the queue depend on. No user-story behavior begins until these
ports exist.

**⚠️ CRITICAL**: `NovaFlowClient`, the auth bridge, and the offline queue all build on these ports — they
are shared foundation.

- [x] T004 [P] Define the transport port in `packages/api-client/src/transport.ts`: `HttpRequest` /
  `HttpResponse` types and the `Transport` interface (`send(req) → Promise<HttpResponse>`); document that a
  transport resolves on 4xx/5xx and only rejects on a genuine transport failure. (FR-001, FR-002.)
- [x] T005 [P] Define the wire types in `packages/api-client/src/types.ts`, mirroring
  `apps/sync-server/src/routes.ts` and kept independent of the server packages: `ApiErrorCode`,
  `GraphNode`, `GraphEdge`, `ImpactResult`, `QueryResult`, `DocState`, `StoredOp`, `HistoryEntry`,
  `CreateNodeInput`, `CreateEdgeInput`, `Properties`, … (FR-021.)
- [x] T006 [P] Define the durable-state port in `packages/api-client/src/storage.ts`: the `KeyValueStore`
  interface (`get`/`set`/`delete`/`keys(prefix)`) and the `MemoryKeyValueStore` default. (FR-018.)
- [x] T007 [P] Define the id port in `packages/api-client/src/ids.ts`: the `IdGenerator` type and
  `uuidGenerator` (uses `crypto.randomUUID` with a robust local fallback for environments without it).
  (FR-019.)
- [x] T008 [P] Define the auth port in `packages/api-client/src/auth.ts`: `AuthState`
  (`accountId`/`workspaceId`/`role`/`token?`), the `AuthProvider` interface (`current()`/`refresh()`), and
  `authHeaders(state)` that stamps `x-account-id`/`x-workspace-id`/`x-role` (+ `Authorization: Bearer`).
  (FR-007.)

**Checkpoint**: All ports + wire types compile. The client, bridge, and queue can be built on them.

---

## Phase 3: User Story 1 - Typed, envelope-aware client over the API (Priority: P1) 🎯 MVP

**Goal**: A `NovaFlowClient` with typed methods over every sync-server route that unwraps `.data`, returns
`undefined` on 204/empty, maps `{ error: { code } }` to a typed `ApiError` (with `position` for
`PARSE_ERROR`), stamps the active principal + an `Idempotency-Key` on unsafe POSTs, and resolves identically
over a fake transport and a real socket.

**Independent Test**: Construct a client over a `FakeTransport` returning `{ data, meta }`, call a typed
method, confirm the unwrapped `.data`, the built URL, and the stamped headers; then point the same client
at a real `node:http` server and confirm the identical end-to-end behavior.

### Tests for User Story 1 ⚠️ (written FIRST)

- [x] T009 [P] [US1] Ship the test harness in `packages/api-client/src/test-support.ts`: a programmable
  `FakeTransport` (records sent requests; handler by call index) plus envelope helpers `ok` / `created` /
  `noContent` / `errEnvelope`. (FR-020.)
- [x] T010 [P] [US1] Unit-test the client in `packages/api-client/src/client.unit.test.ts`: unwraps the
  `{ data }` envelope; stamps `x-account-id`/`x-workspace-id`/`x-role` and builds the URL from base + path;
  sends an `Idempotency-Key` + JSON body + `content-type` on POST; resolves `undefined` on 204/empty; maps
  error envelopes to `ApiError` with the right `code`/`status`. (FR-003, FR-004, FR-007, FR-011, SC-001.)
- [x] T011 [P] [US1] Unit-test error mapping in `packages/api-client/src/errors.unit.test.ts`: each
  `{ error: { code } }` maps to its `ApiError` code/status; an unknown code falls back to `INTERNAL`; a
  `PARSE_ERROR` with `details: { line, column }` exposes a 1-based `position`. (FR-005, FR-006, SC-002.)
- [x] T012 [P] [US1] Integration-test the production transport in
  `packages/api-client/src/client.integration.test.ts`: `FetchTransport` against a real `node:http` server
  over a socket — `GET /v1/health` unwraps data; `POST /v1/nodes` sends auth + idempotency headers and
  returns the node; a 404 envelope maps to `ApiError NOT_FOUND` (status 404); a 422 `PARSE_ERROR` exposes a
  1-based line/column `position`. (FR-002, FR-020, SC-007.)

### Implementation for User Story 1

- [x] T013 [US1] Implement the typed error layer in `packages/api-client/src/errors.ts`: the `ApiError`
  class (`code`/`status`/`details` + derived `position`), `apiErrorFromEnvelope(status, body)` (unknown
  code → `INTERNAL`, default status by code), `networkError(message)` (`NETWORK_ERROR`, status 0), and
  `isApiError`. (FR-005, FR-006.)
- [x] T014 [US1] Implement `FetchTransport` in `packages/api-client/src/transport.ts`: over the platform
  `fetch` (bound to `globalThis` to avoid a browser "Illegal invocation"), throwing a clear error at
  construction when no `fetch` is available; parse the response body as JSON (falling back to text/null) and
  lower-case the headers. (FR-001, FR-002.)
- [x] T015 [US1] Implement the `NovaFlowClient` request pipeline in `packages/api-client/src/client.ts`:
  `buildUrl` (encoded query) and the private `request<T>` method (for a POST generate the `Idempotency-Key`
  ONCE before the loop — or reuse a caller-supplied `idempotencyKey` — stamp `authHeaders`, send via the
  transport, map transport rejection → `NETWORK_ERROR`, unwrap `.data`, 204/empty → `undefined`, map error
  envelope → `ApiError`). (FR-003, FR-004, FR-009, FR-011.)
- [x] T016 [US1] Add the typed route methods to `packages/api-client/src/client.ts`: health (`health`),
  nodes (`createNode`/`getNode`/`updateNode`/`deleteNode`/`impact`), edges (`createEdge`), NovaQL (`query`),
  and CRDT docs/ops/history/restore (`loadDoc`/`commitOp`/`listOps`/`history`/`docAt`/`restore`) — each
  unwrapping `.data` and mapping errors via the shared pipeline. (FR-003.)
- [x] T017 [US1] Publish the public surface in `packages/api-client/src/index.ts`: barrel-export the client,
  auth, errors, transport, storage, offline-queue, ids, and the wire types. (FR-021.)
- [x] T018 [US1] Confirm the US1 suite (T009-T012) green and the baseline gate
  (`pnpm turbo run typecheck lint build` + Vitest unit/integration) stays green.

**Checkpoint**: The typed client unwraps the envelope, maps errors, stamps the principal + idempotency key,
and behaves identically over fake and real transports — the MVP foundation every client epic consumes.

---

## Phase 4: User Story 2 - Recover from a stale session with exactly one refresh + retry (Priority: P1)

**Goal**: On a 401 the client refreshes credentials **exactly once** and retries **exactly once** (reusing
the already-generated `Idempotency-Key`), throwing on a persistent 401 — never a storm, never a loop — with
a single-flighted `MemoryAuthProvider` so concurrent 401s share one refresh.

**Independent Test**: 401-then-200 over a fake transport with a refreshing provider → exactly one refresh,
one retry carrying the rotated bearer, resolves; persistent 401 → one refresh, one retry, then throws (no
loop).

**Reuses**: the US1 request pipeline and `authHeaders` — the refresh-retry is a property of the `request` method.

### Tests for User Story 2 ⚠️ (written FIRST) — NAMED SAFETY INVARIANT

- [x] T019 [US2] **NAMED SAFETY INVARIANT — REFRESH-ONCE** in
  `packages/api-client/src/auth.invariant.test.ts`: (a) 401-then-success → one refresh, one retry, the
  retry carries the refreshed bearer (`Bearer fresh`), resolves; (b) persistent 401 → one refresh, one
  retry, then throws `UNAUTHORIZED` (no loop); (c) 401 with no available credentials → one refresh attempt,
  no retry; (d) concurrent 401s share a single refresh (single-flight). (FR-008, FR-010, SC-003.)

### Implementation for User Story 2

- [x] T020 [US2] Implement the REFRESH-ONCE bridge inside the `request` method in
  `packages/api-client/src/client.ts`: on a 401 with `!refreshed`, set `refreshed = true`, call
  `auth.refresh()`, and `continue` the loop once only if it yielded usable credentials; otherwise fall
  through to throw the mapped `ApiError`. The `Idempotency-Key` is generated before the loop so the single
  retry reuses it (stays exactly-once). (FR-008, FR-009.)
- [x] T021 [US2] Implement `MemoryAuthProvider` in `packages/api-client/src/auth.ts`: holds the current
  `AuthState`, exposes `set`/`signOut`, and single-flights `refresh()` via an `inFlight` promise so
  concurrent 401s share one `onRefresh` call; resolves `true` only when `current()` is now usable, swallows
  refresh errors as `false`. (FR-010.)
- [x] T022 [US2] Confirm the REFRESH-ONCE invariant (T019) green and the baseline gate stays green.

**Checkpoint**: A stale session self-heals with exactly one refresh + one retry, concurrent 401s share one
refresh, and a persistent 401 throws without looping (SC-003).

---

## Phase 5: User Story 3 - Offline unsafe writes that replay exactly once (Priority: P1)

**Goal**: An `OfflineMutationQueue` over a `KeyValueStore` port that dedups on enqueue by natural `key`,
replays each mutation through the typed client carrying that key as the `Idempotency-Key`, classifies
outcomes (ok/retry/drop), is re-entrant-safe, replays in a stable order, and survives restart — so a queued
write produces exactly one server effect even after a dropped ack.

**Independent Test**: Enqueue `createNode` under a key, flush against a fake server that applies one effect
per `Idempotency-Key` but drops the first ack → first flush retains, second flush replays under the same
key, server dedups, queue drains, exactly ONE effect. Duplicate enqueue is a no-op; dedup survives restart;
a poison mutation drops instead of wedging.

**Reuses**: the US1 typed client (`createNode`/`createEdge`/`commitOp` with `{ idempotencyKey }`), the
`KeyValueStore` port, and the typed `ApiError` for outcome classification.

### Tests for User Story 3 ⚠️ (written FIRST) — NAMED SAFETY INVARIANT

- [x] T023 [US3] **NAMED SAFETY INVARIANT — IDEMPOTENT-REPLAY** in
  `packages/api-client/src/offline-queue.invariant.test.ts`: (a) dedup on enqueue — the same logical
  mutation is stored once (second enqueue → `false`, size 1); (b) replay after a DROPPED ACK yields exactly
  one server effect (first flush retains, second flush sends, `server.effects === 1`); (c) survives a
  restart — dedup holds across a fresh queue over the same store; (d) drops a poison mutation
  (`VALIDATION_FAILED`) instead of retaining it forever. (FR-013, FR-014, FR-015, FR-017, SC-004, SC-005,
  SC-006.)

### Implementation for User Story 3

- [x] T024 [US3] Implement `OfflineMutationQueue` in `packages/api-client/src/offline-queue.ts`: the
  `MutationSpec` union (`createNode`/`createEdge`/`commitOp`), `QueuedMutation`
  (`key`/`spec`/`createdAt`/`attempts`), `enqueue` (dedup on `key` → no-op `false` on duplicate), `pending`
  (stable oldest-first then by-key order), `size`, and `flush` (re-entrancy guard; per-mutation
  ok→delete/retry→retain/drop→delete+report; returns `FlushResult`). (FR-012, FR-013, FR-016, FR-017.)
- [x] T025 [US3] Implement outcome classification + the client sender in
  `packages/api-client/src/offline-queue.ts`: `outcomeForError(err)` (transient codes — `NETWORK_ERROR`,
  `RATE_LIMITED`, `QUOTA_EXCEEDED`, `INTERNAL`, in-flight `CONFLICT` — retry; all else drop) and
  `clientSender(client)` that replays each mutation through the typed client carrying `m.key` as the
  `Idempotency-Key`, returning `ok`/`retry`/`drop` (a non-`ApiError` throw classifies as `retry`); the
  queue surfaces permanently-dropped mutations via `FlushResult.dropped`. (FR-014, FR-015, FR-016.)
- [x] T026 [US3] Confirm the IDEMPOTENT-REPLAY invariant (T023) green and the baseline gate stays green.

**Checkpoint**: A queued offline write replays to exactly one server effect even after a dropped ack, dedups
on enqueue, survives restart, and drops poison mutations — the offline-first trust anchor (SC-004/005/006).

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final verification across the four slices and the full gate.

- [x] T027 [P] Confirm the package is framework-agnostic (no React/DOM import) and builds standalone for web
  + RN via `tsup`; the wire types stay independent of the server packages. (FR-021, Principle X.)
- [x] T028 [P] Confirm every POST carries an `Idempotency-Key`, that it is generated once per logical
  request (so a refresh-retry reuses it and stays exactly-once), and that a caller-supplied
  `{ idempotencyKey }` (used by the offline queue) is honored. (FR-009, FR-011; constitution VI.)
- [x] T029 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects — all green (18 unit/integration incl. the real-socket integration,
  plus the two named invariant suites REFRESH-ONCE + IDEMPOTENT-REPLAY).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. The ports (`Transport`/`AuthProvider`/`KeyValueStore`/
  `IdGenerator`) and wire types BLOCK every user story.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (transport port, wire types, auth headers).
  The request pipeline it builds is the substrate for US2 and US3.
- **User Story 2 (Phase 4, P1)**: Depends on US1's `request` pipeline and `authHeaders` — the
  refresh-retry is implemented inside that loop.
- **User Story 3 (Phase 5, P1)**: Depends on US1's typed client (`createNode`/`createEdge`/`commitOp` with
  `{ idempotencyKey }`) and the `KeyValueStore` port; independent of US2.
- **Polish (Phase 6)**: Depends on all three user stories.

### User Story Dependencies

- **US1 (P1)**: Foundation; the MVP. Hard prerequisite of US2 and US3.
- **US2 (P1)**: After US1 (extends the request loop). Independent of US3.
- **US3 (P1)**: After US1 (uses the typed write methods). Independent of US2 — US2 and US3 could be staffed
  in parallel once US1 lands.

### Within Each User Story

- Tests written FIRST (T009-T012, T019, T023) before the implementation tasks.
- Errors layer (T013) before the transport (T014) before the client pipeline (T015) before the route
  methods (T016) before the barrel (T017).
- The refresh-retry (T020) and the single-flighted provider (T021) before validating REFRESH-ONCE (T022).
- The queue core (T024) before outcome classification + sender (T025) before validating IDEMPOTENT-REPLAY
  (T026).

### Parallel Opportunities

- **Setup**: T003 (roadmap doc) runs in parallel with T001/T002.
- **Foundational**: T004-T008 each touch a different file (transport / types / storage / ids / auth) — all
  run in parallel ([P]).
- **US1 tests**: T009-T012 each touch a different file — run in parallel ([P]) before the implementation.
- **Cross-story**: With US1 done, US2 (auth bridge) and US3 (offline queue) touch different files
  (`auth.ts`/`auth.invariant.test.ts` vs `offline-queue.ts`/`offline-queue.invariant.test.ts`) and run in
  parallel.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: the typed client unwraps `.data`, maps errors, stamps the principal + idempotency key,
   and matches a real socket.
3. Ship — every downstream client epic can now talk to the API consistently.

### Incremental Delivery

1. Setup + Foundational → ports + types ready.
2. US1 → test independently → ship (typed envelope-aware client).
3. US2 → test independently → ship (REFRESH-ONCE auth bridge).
4. US3 → test independently → ship (IDEMPOTENT-REPLAY offline queue).

### Named Safety Invariants

- **REFRESH-ONCE** — a 401 triggers exactly one refresh and one retry, never a storm or a loop — proven by
  `packages/api-client/src/auth.invariant.test.ts` (constitution Principle IX, frontend Article 2).
- **IDEMPOTENT-REPLAY** — a queued offline write replays to exactly one server effect, even after a dropped
  ack — proven by `packages/api-client/src/offline-queue.invariant.test.ts` (constitution Principle VI,
  frontend Article 4).

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This epic creates ONE new package (`packages/api-client`), NO server route, NO migration, and NO React/DOM
  dependency — it is pure framework-agnostic logic reused by web + mobile.
- Everything is reached through ports (`Transport`/`AuthProvider`/`KeyValueStore`/`IdGenerator`) so the whole
  client is testable in the node env with fakes; the production `FetchTransport` is additionally proven
  against a real `node:http` socket.
- Verify tests fail before implementing; keep the gate green; commit after each task or logical group.
