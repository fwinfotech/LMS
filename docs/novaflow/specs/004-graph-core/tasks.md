# Tasks: Graph Core — Node/Edge Model, Type Registry, Traversal & Impact Analysis

**Feature Branch**: `004-graph-core`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20)

**Input**: Design documents from `/specs/004-graph-core/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit/integration
coverage (Vitest projects `unit` / `integration` / `invariants`). The named safety invariant guarding this
feature is **TENANT-ISOLATED** — graph data in workspace A is never reachable from workspace B
(constitution Principles I & II) — proven by `packages/graph-core/src/tenant-isolation.invariant.test.ts`.
DB-backed tests skip cleanly via `describe.skipIf(!hasTestDb)` when `TEST_DATABASE_URL` is unset.

**Organization**: Tasks are grouped by user story so each is independently implementable and testable. US1
(typed nodes) and US2 (typed edges + traversal) are the P1 substrate; US3 (impact analysis) is P1 and pure.
Because this feature is BUILT and merged, every task is checked complete.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Could run in parallel (different files, no dependencies).
- **[Story]**: Which user story this task belongs to (US1, US2, US3).
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffolding)

**Purpose**: Stand up the `@novaflow/graph-core` package along the established hexagonal layout, wired to its
two workspace dependencies. No migration and no third-party runtime dependency are introduced.

- [x] T001 Create `packages/graph-core/package.json` as `@novaflow/graph-core` (private ESM) with
  `typecheck`/`lint`/`build` scripts and workspace deps `@novaflow/database` and `@novaflow/shared-kernel`.
- [x] T002 [P] Add `packages/graph-core/tsconfig.json` extending `../../tsconfig.base.json` with node types
  and `include: ["src"]`.
- [x] T003 [P] Add `packages/graph-core/tsup.config.ts` (entry `src/index.ts`, ESM, dts, clean, sourcemap,
  `target: node20`); record the new package's workspace links in `pnpm-lock.yaml`.

---

## Phase 2: Foundational (Domain Types & Ports)

**Purpose**: Define the pure domain shapes and the persistence-agnostic ports that BOTH the application
service and the Postgres adapters depend on. No DB, no service logic yet.

**⚠️ CRITICAL**: The registries, repositories, and `GraphService` cannot be built until the domain types and
ports exist. These are shared foundation.

- [x] T004 Define the domain shapes in `packages/graph-core/src/domain/types.ts`: `GraphNode`, `GraphEdge`,
  `CreateNodeInput`, `CreateEdgeInput`, `NodeQuery` (type + shallow `propertyEquals` + limit/offset),
  `ID`, `Properties`. (FR-001.)
- [x] T005 Define the repository ports in `packages/graph-core/src/domain/ports.ts`: `NodeRepository`
  (`create`/`findById`/`update`/`softDelete`/`query`) and `EdgeRepository`
  (`create`/`findById`/`outgoing`/`incoming`/`byType`/`softDelete`), every method `workspaceId`-first so the
  application never reads across workspaces. (FR-017; Principles II & X.)

**Checkpoint**: Domain types + ports compile. Registries, impact, repositories, and service can begin.

---

## Phase 3: User Story 1 - Create and read typed nodes in a workspace (Priority: P1) 🎯 MVP

**Goal**: A caller can create a validated, defaulted, typed node in a workspace, read/query/update/soft-delete
it, all workspace-scoped, with invalid input rejected by a typed `ValidationFailedError`.

**Independent Test**: Create a `Task` with only a `title` via `GraphService.createNode`, confirm `status`
defaults to `open`, read it back, query by type, update `status`, soft-delete, and confirm a later read
throws not-found — while a second workspace sees none of it.

### Tests for User Story 1

- [x] T006 [P] [US1] Unit-test the node type validator in
  `packages/graph-core/src/domain/node-types.unit.test.ts` (6 cases): applies defaults (`Task.status → open`),
  rejects a missing required property with `{ errors: { title: 'required' } }`, rejects an out-of-enum value,
  passes through custom/unknown properties, throws on an unknown node type, and supports registering a custom
  type. (FR-002, FR-003, FR-004, FR-005.)

### Implementation for User Story 1

- [x] T007 [US1] Implement the node type registry + validator in
  `packages/graph-core/src/domain/node-types.ts`: `PropertyType`/`PropertySchema`/`NodeTypeDefinition`, the 7
  `SYSTEM_NODE_TYPES` (`Task`, `Epic`, `Doc`, `Goal`, `Person`, `Team`, `ExternalObject`) with their per-field
  schemas and `TASK_STATUSES`, the `checkType` JSON-schema-subset checker (`string`/`number`/`boolean`/`date`/
  `enum`/`json`), and `NodeTypeRegistry.validate` that defaults declared props, type-checks them into a
  per-field error map, passes through undeclared props, and throws `ValidationFailedError`. (FR-002–FR-005.)
- [x] T008 [US1] Implement the Postgres row mappers in `packages/graph-core/src/infrastructure/rows.ts`:
  `NodeRow`/`EdgeRow`, `NODE_COLUMNS`/`EDGE_COLUMNS`, and `rowToNode`/`rowToEdge` (snake_case → camelCase,
  ISO-normalize timestamps, null-safe `properties`/`deleted`).
- [x] T009 [US1] Implement `PgNodeRepository` in `packages/graph-core/src/infrastructure/pg-node-repository.ts`:
  `create` (jsonb insert), `findById`/`update`/`softDelete` (all `WHERE workspace_id = $1 AND ... AND deleted
  IS NULL`, `update` bumps `updated = now()`, `softDelete` sets `deleted = now()` and returns affected-rows>0),
  and `query` building `workspace_id` + `deleted IS NULL` + optional `type` + jsonb `properties->>` equality
  predicates, ordered `created ASC, id ASC`, with optional `LIMIT`/`OFFSET`. (FR-018.)
- [x] T010 [US1] Implement `GraphService.createNode`/`getNode`/`updateNode`/`deleteNode`/`query` in
  `packages/graph-core/src/application/graph-service.ts`: validate+default on create (UUIDv7 id when none),
  re-validate merged properties on update, throw `NotFoundError` from get/update/delete when the row is absent
  in the workspace. (FR-008, FR-009.)

**Checkpoint**: Typed nodes are creatable, validated, queryable, updatable, and soft-deletable per workspace.

---

## Phase 4: User Story 2 - Link nodes with typed edges and traverse them (Priority: P1)

**Goal**: A caller can link two same-workspace nodes with a known edge type and traverse outgoing/incoming
edges by direction and optional type; unknown edge types and cross-workspace endpoints are rejected.

**Independent Test**: Create two `Task`s, link them `depends_on`, read the source's outgoing and the target's
incoming edges; reject an unknown edge type; reject a link whose endpoints span two workspaces.

### Implementation for User Story 2

- [x] T011 [P] [US2] Implement the edge type registry in `packages/graph-core/src/domain/edge-types.ts`: the 9
  `SYSTEM_EDGE_TYPES` (`depends_on`, `blocks`, `informs`, `created_by`, `part_of`, `mentions`, `assigned_to`,
  `child_of`, `relates_to`), `DEPENDENCY_EDGE_TYPES = ['depends_on', 'blocks']`, and `EdgeTypeRegistry`
  (`has`/`register`/`list`). (FR-006, FR-007.)
- [x] T012 [US2] Implement `PgEdgeRepository` in `packages/graph-core/src/infrastructure/pg-edge-repository.ts`:
  `create` (jsonb insert with `from_id`/`to_id`), `findById`, `outgoing`/`incoming` (by `from_id`/`to_id`,
  optional `type`), `byType`, and `softDelete` — every statement `WHERE workspace_id = $1 AND ... AND deleted
  IS NULL`. (FR-011, FR-018.)
- [x] T013 [US2] Implement `GraphService.linkNodes`/`outgoing`/`incoming` in
  `packages/graph-core/src/application/graph-service.ts`: reject an unknown edge type with
  `ValidationFailedError`, verify BOTH endpoints exist in the workspace (`NotFoundError` —
  "must both exist") before creating the edge (UUIDv7 id, default empty properties), and pass traversal
  through to the edge repository. (FR-010, FR-011; Principle II.)

**Checkpoint**: Typed, endpoint-checked, workspace-scoped edges are creatable and traversable both directions.

---

## Phase 5: User Story 3 - Analyze dependency impact with cycle detection (Priority: P1)

**Goal**: A caller can compute, for a node, its upstream/downstream dependency sets and any cycles, over the
normalized `depends_on`/`blocks` "needs" relation, depth-boundable and cycle-safe.

**Independent Test**: Build `A depends_on B depends_on C`, compute impact of `B` (upstream `[C]`, downstream
`[A]`, no cycles); build a 2-node cycle and confirm it is reported; confirm `maxDepth` bounds the BFS.

### Tests for User Story 3

- [x] T014 [P] [US3] Unit-test the pure impact module in
  `packages/graph-core/src/domain/impact.unit.test.ts` (6 cases): upstream/downstream split on a chain, full
  depth-3 affected set from the chain head, a marked 2-node cycle, a marked self-loop, `maxDepth` respected,
  and `toNeedsEdges` normalizing `depends_on` while reversing `blocks` and ignoring other types. (FR-012–FR-015.)

### Implementation for User Story 3

- [x] T015 [US3] Implement the pure impact module in `packages/graph-core/src/domain/impact.ts`: `NeedsEdge`/
  `ImpactResult`/`ImpactOptions`; `buildAdjacency` (forward + backward); depth-bounded `bfs`; Tarjan
  `findCycles` (multi-node SCCs and self-loops) over the affected component; `computeImpact` (upstream BFS,
  downstream BFS, affected-component cycle pass, sorted results); and `toNeedsEdges` (`depends_on` keeps
  direction, `blocks` reverses, others ignored). (FR-012, FR-013, FR-014, FR-015.)
- [x] T016 [US3] Implement `GraphService.impact` in
  `packages/graph-core/src/application/graph-service.ts`: assert the root exists in the workspace
  (`NotFoundError`), load `DEPENDENCY_EDGE_TYPES` edges via `edges.byType`, normalize with `toNeedsEdges`, and
  return `computeImpact(rootId, needs, options)`. (FR-016; Principle II.)

**Checkpoint**: Impact analysis returns correct upstream/downstream/cycle results, workspace-scoped and pure.

---

## Phase 6: Integration, Named Invariant & Barrel

**Purpose**: Wire the DB-backed service tests, the named tenant-isolation invariant, and the public barrel —
the trust spine and the package's consumable surface.

- [x] T017 [US1+US2+US3] Add DB-backed service integration tests in
  `packages/graph-core/src/application/graph-service.integration.test.ts` (5 cases, `describe.skipIf(!hasTestDb)`):
  create a `Task` with validated defaults and read it back; link nodes and traverse both directions; compute
  impact across a dependency chain (`upstream`/`downstream`/`cycles`); update then soft-delete a node; reject
  an unknown edge type. (SC-005.)
- [x] T018 **NAMED SAFETY INVARIANT — TENANT-ISOLATED** — add
  `packages/graph-core/src/tenant-isolation.invariant.test.ts` (3 cases, `describe.skipIf(!hasTestDb)`):
  (a) a node in A is invisible + immutable from B (query/get/update/delete all not-found from B, still present
  in A); (b) edges, traversal, and impact are workspace-scoped (B sees no outgoing/incoming, `impact(B, ...)`
  not-found, A's impact correct); (c) cannot link across workspaces (both endpoints must be in the same
  workspace). (FR-009, FR-010, FR-016, SC-003; Principles I & II.)
- [x] T019 Export the public surface from `packages/graph-core/src/index.ts`: `GraphService`/`GraphServiceDeps`,
  the edge/node registries + system-type constants + `TASK_STATUSES`, the impact functions/types, the
  repository ports, the domain types, and `PgNodeRepository`/`PgEdgeRepository`. (FR-019.)
- [x] T020 Run the gate green: `pnpm turbo run typecheck lint build` plus the Vitest `unit` + `integration` +
  `invariants` projects — 44 tests green total across the monorepo after this feature; DB-backed suites skip
  cleanly when `TEST_DATABASE_URL` is unset.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. Domain `types.ts` + `ports.ts` BLOCK every later phase.
- **US1 (Phase 3, P1, MVP)**: Depends on Foundational (uses `types`, `ports`, `ValidationFailedError`,
  `NotFoundError`, `uuidv7`). The node validator + Pg node repo + node service methods.
- **US2 (Phase 4, P1)**: Depends on Foundational and on US1's `GraphService` skeleton + `rows.ts`. Adds the
  edge registry, Pg edge repo, and link/traversal service methods.
- **US3 (Phase 5, P1)**: The pure impact module depends only on `types.ts` and could be built in parallel with
  US1/US2; `GraphService.impact` (T016) depends on US2's edge `byType` and the `DEPENDENCY_EDGE_TYPES` constant.
- **Integration/Invariant/Barrel (Phase 6)**: Depends on US1+US2+US3 being implemented.

### Within Each User Story

- Domain types + ports (Phase 2) before any registry/repo/service.
- Node validator (T007) before the node service methods (T010); `rows.ts` (T008) before both Pg repos.
- Edge registry (T011) and Pg edge repo (T012) before link/traversal (T013).
- Pure impact (T015) before `GraphService.impact` (T016).
- The named invariant (T018) and integration tests (T017) after the service is complete; barrel (T019) last.

### Parallel Opportunities

- **Setup**: T002 and T003 ([P]) alongside T001.
- **US1 vs US3 domain**: `node-types.ts` (T007) and `impact.ts` (T015) are independent pure modules — buildable
  in parallel.
- **Edge registry**: T011 ([P]) is independent of the node-side work.
- **Unit tests**: T006 (`node-types.unit.test.ts`) and T014 (`impact.unit.test.ts`) touch different files — [P].

---

## Implementation Strategy

### MVP First (Domain + US1)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: typed nodes are creatable/validated/queryable/soft-deletable per workspace.
3. The node half of the graph heart is usable.

### Incremental Delivery

1. Setup + Foundational → domain types + ports ready.
2. US1 → typed nodes (MVP).
3. US2 → typed edges + traversal.
4. US3 → impact analysis with cycle detection.
5. Phase 6 → DB integration, the TENANT-ISOLATED invariant, and the public barrel; gate green.

### Named Safety Invariant

**TENANT-ISOLATED** — a node/edge in workspace A is unreachable from workspace B by read, query, update,
delete, outgoing/incoming traversal, impact, or cross-workspace link — proven by
`packages/graph-core/src/tenant-isolation.invariant.test.ts` (3 tests, Vitest `invariants` project).
(Constitution Principles I & II.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates ONE new package, NO migration, and NO third-party runtime dependency (the
  JSON-schema-subset validator and the Tarjan SCC are hand-written, dependency-light, and pure).
- DB-backed integration and invariant tests skip cleanly when `TEST_DATABASE_URL` is unset.
- The domain and `GraphService` import no `pg`; only the `infrastructure/*` adapters do (Principle X).
