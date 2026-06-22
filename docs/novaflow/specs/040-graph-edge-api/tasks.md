# Tasks: Graph Edge API & Dependency Visualization

**Feature Branch**: `040-graph-edge-api`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/040-graph-edge-api/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit/integration
coverage (Vitest projects `unit` / `integration` / `invariants`). The named safety invariant guarding this
feature is **edge reads never cross workspace boundaries** (constitution Principles I & II). DB-backed tests
skip cleanly when `TEST_DATABASE_URL` is unset.

**Organization**: Tasks are grouped by user story so each story can be implemented, tested, and shipped
independently. US1 (read edges over HTTP) is the hard dependency for US2's post-create refresh and is the
MVP. US2 (create edges from web UI) and US3 (navigable impact) layer on top.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the workspace builds and the touched packages/apps are baseline-green before extending
them. No new package, no migration, no new dependency is introduced by this epic.

- [ ] T001 Verify baseline gate is green before changes: run `pnpm turbo run typecheck lint build` and the
  Vitest `unit` + `integration` + `invariants` projects at repo root, confirming `packages/graph-core`,
  `packages/permissions`, `apps/sync-server`, and `apps/web` are all currently passing (no edits yet).
- [ ] T002 [P] Confirm reuse surfaces exist and read their signatures (no edits): `EdgeRepository.byType` in
  `packages/graph-core/src/domain/ports.ts`, `PgEdgeRepository.byType` in
  `packages/graph-core/src/infrastructure/pg-edge-repository.ts`, `SYSTEM_EDGE_TYPES` in
  `packages/graph-core/src/domain/edge-types.ts`, `computeImpact`/impact shape in
  `packages/graph-core/src/domain/impact.ts`, and `POST /v1/edges` in `apps/sync-server/src/routes.ts`.
- [ ] T003 [P] Confirm client reuse surfaces (no edits): `NovaFlowClient.createEdge` in
  `packages/api-client/src/client.ts`, `SyncEngine.createEdge` in `packages/api-client/src/sync-engine.ts`,
  and the idempotency-keyed `createEdge` replay in `packages/api-client/src/offline-queue.ts`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Add the cross-cutting authorization ability and the application-service passthrough that BOTH
the read route (US1) and downstream consumers depend on. No user-story route/UI work begins until this phase
is complete.

**⚠️ CRITICAL**: US1 cannot wire its route until `edge:read` exists and `GraphService.edgesByType` is in
place. These two items are shared foundation.

- [ ] T004 [US1] Add the `edge:read` action to the ability matrix in `packages/permissions/src/roles.ts`:
  extend the `Action` union and the `MIN_ROLE` map with `'edge:read'` at `min: guest` (mirrors `node:read`,
  the lowest read tier); leave the existing `edge:create` at `min: member` untouched. (Constitution III.)
- [ ] T005 [US1] Add `async edgesByType(workspaceId: string, type: string)` to `GraphService` in
  `packages/graph-core/src/application/graph-service.ts` as a thin passthrough to
  `EdgeRepository.byType(workspaceId, type)`: trim/validate `type` (reject empty/blank by throwing
  `ValidationFailedError` from `@novaflow/shared-kernel`), add NO new persistence logic, and return the
  repository result unchanged. (FR-006, Principle X.)

**Checkpoint**: Authorization ability + service passthrough exist and typecheck. User stories can begin.

---

## Phase 3: User Story 1 - Read the relationships in the graph (Priority: P1) 🎯 MVP

**Goal**: Expose `GET /v1/edges?type=` so any internal client can enumerate the edges of a given type in the
caller's workspace, in the standard `{ data, meta }` envelope, with workspace isolation, soft-delete
exclusion, typed validation (never a 500), and role-gated authorization.

**Independent Test**: Seed a workspace with several `depends_on` edges and some `blocks` edges, call
`GET /v1/edges?type=depends_on`, and confirm exactly the `depends_on` edges (no other types, no other
workspaces, no soft-deleted edges) come back in the envelope; missing/blank `type` returns a typed 4xx.

### Tests for User Story 1 ⚠️ (write FIRST, ensure they FAIL before implementation)

- [ ] T006 [P] [US1] **NAMED SAFETY INVARIANT** — "edge reads never cross workspace boundaries": add an
  edge-by-type cross-workspace-leakage invariant to
  `packages/graph-core/src/tenant-isolation.invariant.test.ts` that seeds two workspaces each with
  `depends_on` edges and asserts `GraphService.edgesByType(workspaceA, 'depends_on')` returns only
  workspace A's edges and zero of workspace B's. (FR-003, SC-001; Principles I & II.)
- [ ] T007 [P] [US1] Add an authorization-gate invariant for `edge:read` to
  `packages/permissions/src/authz.invariant.test.ts`: `guest` (and above) is allowed `edge:read`; assert the
  floor is `guest` and that `edge:create` remains `member`-gated (no privilege regression). (FR-005,
  Principle III.)
- [ ] T008 [P] [US1] Extend `GraphService.edgesByType` unit/integration coverage in
  `packages/graph-core/src/application/graph-service.integration.test.ts`: returns edges of the requested
  type, excludes soft-deleted edges (FR-004), returns an empty array for an unmatched type, and throws
  `ValidationFailedError` for an empty/blank `type` (FR-002).
- [ ] T009 [P] [US1] Add `GET /v1/edges` route integration tests to
  `apps/sync-server/src/routes.integration.test.ts`: (a) 200 with exactly the by-type edges in `{ data, meta }`;
  (b) 200 with empty `data` for a type with no edges (not a 500); (c) missing `type` query → 4xx with
  `error.code` `VALIDATION_FAILED`; (d) blank/whitespace `type` → 4xx; (e) unauthenticated request rejected;
  (f) below-floor role rejected with an authorization error code. (FR-001, FR-002, FR-005, FR-018, SC-003.)
- [ ] T010 [P] [US1] Add a route-level tenant-scope invariant to
  `apps/sync-server/src/api-tenant-scope.invariant.test.ts`: a member of workspace A calling
  `GET /v1/edges?type=depends_on` never receives workspace B's edges (HTTP-boundary proof of the named
  invariant). (FR-003, SC-001.)

### Implementation for User Story 1

- [ ] T011 [US1] Implement `GET /v1/edges` in `apps/sync-server/src/routes.ts`: a Fastify querystring schema
  with `required: ['type']` and a `minLength: 1` (plus trim/blank guard) so a missing/empty/blank `type`
  yields `VALIDATION_FAILED`/422 (never a 500); resolve the principal via the existing `requirePrincipal`,
  enforce `PolicyService.assertCan('edge:read')`, call `graph.edgesByType(principal.workspaceId, type)`, and
  return `envelope(edges)`. Register under the `/v1` prefix consistent with the existing `POST /v1/edges`.
  (FR-001, FR-002, FR-003, FR-005, FR-006, FR-018.)
- [ ] T012 [US1] Run the US1 test suite (T006–T010) green and confirm the baseline gate
  (`pnpm turbo run typecheck lint build` + Vitest unit/integration/invariants) stays green.

**Checkpoint**: `GET /v1/edges?type=` is live, isolated, validated, and authorized — the MVP. Edges are now
readable over HTTP for every downstream consumer (US2 refresh, US3, future CPM/dependency views).

---

## Phase 4: User Story 2 - Create relationships from the web UI (Priority: P1)

**Goal**: Give a workspace member a human link/relate affordance in the node inspector that creates an edge
from the viewed node to a chosen target of a chosen edge type, through the existing offline-queued,
idempotency-keyed `client.createEdge` path; refresh the UI without a full reload; hide/disable the affordance
when the role lacks `edge:create`; render an error banner on rejection.

**Independent Test**: From a node's inspector, open the link affordance, pick a target node and edge type,
confirm; verify a new edge exists by reading edges of that type (US1) and that the relationship renders in
the UI without a manual page reload.

**Reuses**: `packages/api-client` `createEdge`/`SyncEngine.createEdge`/`OfflineQueue` UNCHANGED (offline +
idempotency already implemented); US1's `GET /v1/edges` for the post-create refresh.

### Tests for User Story 2 ⚠️ (write FIRST, ensure they FAIL before implementation)

- [ ] T013 [P] [US2] Add a unit test for the new `link-edge.tsx` affordance in
  `apps/web/src/components/link-edge.unit.test.tsx`: blocks submission and shows an inline validation message
  until BOTH a target node and an edge type are selected, and sends no request in that state (FR-008, US2-4);
  renders an error banner (no blank screen) when the create is rejected (FR-012, US2-5, SC-006).
- [ ] T014 [P] [US2] Add a unit test asserting the affordance is hidden/disabled when the session role lacks
  `edge:create`, in `apps/web/src/components/link-edge.unit.test.tsx` (FR-011, US2-2); the edge-type options
  are drawn from `SYSTEM_EDGE_TYPES` (spec Assumptions).
- [ ] T015 [P] [US2] Add a unit test for the new hooks in `apps/web/src/hooks/use-edge.unit.test.ts`:
  `useCreateEdge` routes through `SyncEngine.createEdge` and invalidates/refetches the relevant edge queries
  on success; `useEdgesByType` calls the client `GET /v1/edges` wrapper. (FR-009, FR-010.)

### Implementation for User Story 2

- [ ] T016 [P] [US2] Add a typed `edgesByType(type)` read method to `NovaFlowClient` in
  `packages/api-client/src/client.ts` as a one-line `GET /v1/edges?type=` wrapper that unwraps `.data` and
  maps `{ error: { code } }` to the existing typed `ApiError` (the only api-client change; `createEdge`
  stays untouched). (FR-010, Principle IX.)
- [ ] T017 [US2] Create `apps/web/src/hooks/use-edge.ts` with `useCreateEdge` (wraps
  `SyncEngine.createEdge` from `useClient`, invalidates edge/impact queries on success → no full reload) and
  `useEdgesByType` (wraps `client.edgesByType`, keyed by workspace id like the existing node/impact queries
  so workspace switch purges cache). (FR-009, FR-010; Principle II cache keying.)
- [ ] T018 [US2] Create `apps/web/src/components/link-edge.tsx`: a link/relate affordance taking a target
  node id and an edge type selected from `SYSTEM_EDGE_TYPES`, with inline validation blocking submission
  until both are set (FR-008), calling `useCreateEdge` (FR-009), reusing `ErrorBanner` from
  `apps/web/src/components/status.tsx` on rejection (FR-012), and gated by the session role from
  `useSession` in `apps/web/src/lib/runtime-context.tsx` (hidden/disabled without `edge:create`, FR-011).
- [ ] T019 [US2] Mount the `link-edge.tsx` affordance inside the node inspector in
  `apps/web/src/components/node-inspector.tsx` (reachable from the viewed node's context, FR-007), passing
  the viewed node as the edge `from` and triggering the inspector's edge refresh on success (FR-010).
- [ ] T020 [US2] Run the US2 test suite (T013–T015) green and confirm the baseline gate stays green.

**Checkpoint**: A member can create a relationship from the web UI in under 30s (SC-002), offline-safe
exactly-once (SC-005), with role-gated affordance and no blank-screen errors. US1 + US2 deliver the core
"make the graph creatable and readable" unlock.

---

## Phase 5: User Story 3 - Navigate the graph from impact results (Priority: P2)

**Goal**: Render the impact endpoint's existing upstream/downstream id arrays and cycle groups as clickable
items in the node inspector that re-target the inspector hop by hop; distinguish cycle members; show an
explicit empty state; surface a not-found state when a clicked node is gone. Zero backend change.

**Independent Test**: Open the inspector on a node with known upstream and downstream dependencies, confirm
the affected ids render as clickable items, click one, and confirm the inspector re-targets to that node and
shows its own impact (multi-hop traversal); clicking a deleted node shows a not-found state.

**Reuses**: the existing impact endpoint (already returns `upstream`/`downstream`/`cycles`) and the existing
`useImpact`/`useNode` hooks in `apps/web/src/hooks/use-node.ts`; no new backend work.

### Tests for User Story 3 ⚠️ (write FIRST, ensure they FAIL before implementation)

- [ ] T021 [P] [US3] Extend `apps/web/src/components/node-inspector.unit.test.tsx`: upstream and downstream
  ids render as individually clickable items (not just counts, FR-013, SC-004); clicking an item re-targets
  the inspector to that node and shows its impact (FR-014, US3-2).
- [ ] T022 [P] [US3] Extend `apps/web/src/components/node-inspector.unit.test.tsx`: a node in a dependency
  cycle is visually distinguished from plain upstream/downstream, and traversing cycle members does not loop
  infinitely (FR-015, US3-3); an explicit empty state shows when a node has no dependencies in either
  direction (FR-016, US3-4); navigating to a deleted/missing node shows a not-found state, not a crash or
  blank screen (FR-017, US3-1 not-found edge case, SC-006); a large fan-out (hundreds of ids) still renders
  navigably (spec Edge Cases, SC-004).

### Implementation for User Story 3

- [ ] T023 [US3] Edit `apps/web/src/components/node-inspector.tsx` to replace the count-only impact rendering
  (`upstream.length` / `downstream.length`) with lists of individually clickable upstream and downstream
  node items (FR-013), each re-targeting the inspector to its node via the existing `useNode`/`useImpact`
  re-fetch on click (FR-014). Guard traversal against infinite loops on cyclic graphs (FR-015).
- [ ] T024 [US3] In `apps/web/src/components/node-inspector.tsx`, mark cycle members distinctly using the
  impact result's `cycles` groups (FR-015, US3-3); add an explicit empty state when both upstream and
  downstream are empty (FR-016); and render a clear not-found state (reusing `status.tsx`) when a re-targeted
  node id no longer resolves (FR-017, SC-006).
- [ ] T025 [US3] Run the US3 test suite (T021–T022) green and confirm the baseline gate stays green.

**Checkpoint**: From any node's inspector a member can reach any directly-impacting/impacted node in one
click and traverse arbitrarily many hops (SC-004), with cycles flagged, empty and not-found states explicit,
and large fan-outs navigable — all with no backend change.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final verification, observability, and consistency across the three stories.

- [ ] T026 [P] Verify `GET /v1/edges` emits structured request-id logging consistent with existing routes in
  `apps/sync-server/src/routes.ts` (observability is not optional for shippable services).
- [ ] T027 [P] Confirm every error path in this feature renders a banner/boundary/empty-state and none
  blank-screens (auth, validation, not-found, offline) across `link-edge.tsx` and `node-inspector.tsx`
  (SC-006; Principle IX).
- [ ] T028 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects, and run the manual smoke per `/run-app` to drive `GET /v1/edges`,
  the link affordance, and inspector traversal against a live sync-server.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. T004 (`edge:read` ability) and T005 (`edgesByType` service)
  BLOCK the US1 route and its tests.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (needs `edge:read` + `edgesByType`).
- **User Story 2 (Phase 4, P1)**: Depends on Foundational; its post-create refresh (`useEdgesByType` /
  `client.edgesByType`) consumes US1's `GET /v1/edges`, so the refresh path lands cleanest after US1. The
  create itself reuses the already-existing `POST /v1/edges` + `client.createEdge` and could be built in
  parallel with US1, but T016/T017 depend on the US1 route existing.
- **User Story 3 (Phase 5, P2)**: Depends on Foundational only for ability/gate parity; it needs NO US1/US2
  backend work (impact ids already exist). It can run fully in parallel with US1 and US2 once the inspector
  isn't being concurrently rewritten — note T019 (US2) and T023/T024 (US3) both edit `node-inspector.tsx`,
  so they must be serialized against each other (see Parallel Opportunities).
- **Polish (Phase 6)**: Depends on all desired user stories being complete.

### User Story Dependencies

- **US1 (P1)**: Standalone after Foundational. The hard prerequisite of US2's refresh and a downstream
  enabler generally.
- **US2 (P1)**: After Foundational; refresh path after US1. Reuses api-client write path unchanged.
- **US3 (P2)**: After Foundational; independent of US1/US2 backend. Shares only the `node-inspector.tsx`
  file with US2's T019.

### Within Each User Story

- Tests (T006–T010, T013–T015, T021–T022) are written FIRST and must FAIL before their implementation tasks.
- Service/ability before route (Foundational T004/T005 before route T011).
- Client read wrapper (T016) before the hook (T017) before the component (T018) before mounting it (T019).
- Inspector impact rework (T023) before cycle/empty/not-found states (T024).
- Each story is independently completable and testable; stop at any checkpoint to validate.

### Parallel Opportunities

- **Setup**: T002 and T003 run in parallel ([P]); T001 is the baseline check.
- **Foundational**: T004 (`packages/permissions/src/roles.ts`) and T005
  (`packages/graph-core/src/application/graph-service.ts`) touch different files — run in parallel.
- **US1 tests**: T006, T007, T008, T009, T010 each touch a different test file — run all five in parallel
  ([P]) before T011.
- **US2 tests**: T013/T014 (same file `link-edge.unit.test.tsx` — serialize against each other) and T015
  (`use-edge.unit.test.ts`) can run alongside each other where files differ; T016 (`api-client`) is
  independent of the web test files and can proceed in parallel.
- **US3 tests**: T021 and T022 edit the same file (`node-inspector.unit.test.tsx`) — serialize against each
  other but run in parallel with US1/US2 tasks in other files.
- **Cross-story**: With the foundation done, US1, US2, and US3 can be staffed in parallel by different
  developers. The ONE serialization constraint is `apps/web/src/components/node-inspector.tsx`, edited by
  both T019 (US2) and T023/T024 (US3) — do not edit it concurrently; complete one story's inspector change
  before the other's.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: `GET /v1/edges?type=` returns isolated, validated, authorized edges in the envelope.
3. Ship — the edge half of the graph is now readable over HTTP.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 → test independently → ship (MVP: graph readable).
3. US2 → test independently → ship (graph creatable from the UI).
4. US3 → test independently → ship (graph navigable hop-by-hop).

### Named Safety Invariant

**Edge reads never cross workspace boundaries** — proven at the service layer (T006,
`packages/graph-core/src/tenant-isolation.invariant.test.ts`) and at the HTTP boundary (T010,
`apps/sync-server/src/api-tenant-scope.invariant.test.ts`). Plus the `edge:read` authorization-gate
invariant (T007, `packages/permissions/src/authz.invariant.test.ts`). (Constitution Principles I, II, III.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This epic creates NO new package, NO migration, NO new persistence logic, and NO new write endpoint.
- The only `packages/api-client` change is the one-line `edgesByType` read wrapper (T016); `createEdge` and
  the offline/idempotency path are reused unchanged.
- DB-backed integration tests skip cleanly when `TEST_DATABASE_URL` is unset.
- Verify tests fail before implementing; keep the gate green; commit after each task or logical group.
