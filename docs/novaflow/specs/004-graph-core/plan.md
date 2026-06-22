# Implementation Plan: Graph Core — Node/Edge Model, Type Registry, Traversal & Impact Analysis

**Branch**: `004-graph-core` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-graph-core/spec.md`

**Note**: As-built plan, backfilled 2026-06-20 from the merged `004-graph-core` commit
(`5656849`). It describes the `@novaflow/graph-core` package exactly as it exists on `main`.

## Summary

Build `@novaflow/graph-core` — the graph heart every NovaFlow feature queries. It layers a
workspace-scoped domain, ports, Postgres adapters, and an application service on top of the raw
`nodes`/`edges` tables from `001-database-foundation` and the ids/errors from `002-shared-kernel`:

1. **Domain (pure, no infrastructure)** — `GraphNode`/`GraphEdge` shapes; a `NodeTypeRegistry` seeded
   with seven system types (`Task`, `Epic`, `Doc`, `Goal`, `Person`, `Team`, `ExternalObject`) and a
   focused JSON-schema-subset validator that defaults declared properties, type-checks them, collects a
   per-field error map, and passes custom/unknown properties through; an `EdgeTypeRegistry` of nine system
   edge types with `depends_on`/`blocks` flagged as the dependency types.
2. **Impact analysis (pure)** — `computeImpact` over a normalized "needs" relation: `depends_on` keeps
   direction, `blocks` reverses it; BFS upstream (what the root needs) and downstream (what needs the
   root), depth-boundable; Tarjan's SCC algorithm marks cycles (multi-node components and self-loops) over
   the affected component. Unit-testable without a database.
3. **Ports + Postgres adapters (hexagonal)** — `NodeRepository`/`EdgeRepository` interfaces, every method
   `workspaceId`-first; `PgNodeRepository`/`PgEdgeRepository` implement them so EVERY SQL statement is
   `workspace_id = $1 AND deleted IS NULL`, with `properties->>` jsonb predicates and deterministic ordering.
4. **Application service** — `GraphService` holds the rules: type validation on create/update, unknown-edge
   rejection + both-endpoints-exist checks on link, workspace-scoped traversal, and impact (root-exists
   check, load dependency edges, normalize, compute).

**Named safety invariant**: **TENANT-ISOLATED** — a node/edge in workspace A is unreachable from
workspace B by read, query, update, delete, traversal, impact, or cross-workspace link, proven by
`packages/graph-core/src/tenant-isolation.invariant.test.ts` (3 tests). 44 tests green total across the
monorepo unit/integration/invariants projects after this feature landed.

## Technical Context

**Language/Version**: TypeScript (strict, per `tsconfig.base.json`) on Node 20 (the package builds to ESM
with `target: node20` via tsup).

**Primary Dependencies**: `@novaflow/shared-kernel` (`uuidv7` for id generation, `ValidationFailedError`
and `NotFoundError` for typed failures) and `@novaflow/database` (the `Pool` type for the Pg repositories
and the `@novaflow/database/testing` harness — `createTestPool`, `applyMigrations`, `resetDatabase`,
`hasTestDb` — for DB-backed tests). No third-party runtime dependency: the property validator is a
hand-written JSON-schema subset (no `ajv`); impact uses a hand-written Tarjan SCC. Build tooling: `tsup`
(ESM + d.ts), `vitest`, `tsc`, `eslint`.

**Storage**: PostgreSQL via raw `pg` (the `Pool` from `@novaflow/database`). Reads/writes the existing
`nodes` table (`id, workspace_id, type, properties jsonb, created, updated, deleted`) and `edges` table
(`id, workspace_id, from_id, to_id, type, properties jsonb, created, deleted`). No migration is added by
this feature — the schema and its append-only/temporal triggers come from `001-database-foundation`.

**Testing**: Vitest projects. `unit` — `impact.unit.test.ts` (6) and `node-types.unit.test.ts` (6), both
pure, no DB. `integration` — `graph-service.integration.test.ts` (5) against `TEST_DATABASE_URL`,
skipping via `describe.skipIf(!hasTestDb)` when unset. `invariants` —
`tenant-isolation.invariant.test.ts` (3), the named safety invariant, also DB-backed and skip-clean.

**Target Platform**: Linux/Node — a framework-agnostic domain/infra package consumed by the sync-server
and other packages. No browser or mobile surface in this feature.

**Project Type**: Library package within the NovaFlow Turborepo/pnpm monorepo (`packages/graph-core`),
following the clean/hexagonal layout `domain/` → `application/` → `infrastructure/`.

**Performance Goals**: No per-feature latency target. Node/edge reads are single indexed `SELECT`s scoped
by `workspace_id` (+ `deleted IS NULL`); impact runs BFS + Tarjan in memory over the workspace's
dependency edges (linear in nodes + edges of the affected component). Cycle detection is depth-unbounded
but bounded by the affected component, not the whole workspace.

**Constraints**: Domain has no infrastructure dependency (Article X); every repository method and every
service method is workspace-scoped (Article II); cycles are detected, not stored (Article I); invalid
input raises typed errors, never a partial write; the validator pass-through keeps the graph flexible.

**Scale/Scope**: One new package, ~1,039 lines added across 18 files (3 config, 1 barrel, 5 domain files +
2 unit tests, 3 infrastructure files, 1 application service + 1 integration test, 1 invariant test). No new
runtime dependency, no migration, no route, no UI.

## Constitution Check

*GATE: re-checked against the as-built code. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. Nodes and edges are the only model; nothing
  is denormalized. Dependency **cycles are detected, not stored**: `findCycles` in
  `src/domain/impact.ts` runs Tarjan's SCC over the affected component and reports multi-node components
  and self-loops in `ImpactResult.cycles`, while the `nodes`/`edges` tables hold no cycle state. The named
  safety invariant guarding the feature is **TENANT-ISOLATED**, proven by
  `src/tenant-isolation.invariant.test.ts`.
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. Every `NodeRepository`/`EdgeRepository`
  method takes `workspaceId` as its first argument (`src/domain/ports.ts`), and every SQL statement in
  `PgNodeRepository`/`PgEdgeRepository` filters `workspace_id = $1 AND deleted IS NULL`. `GraphService`
  never reads or writes across workspaces; `linkNodes` verifies both endpoints exist *in the passed
  workspace* before creating an edge, so no cross-workspace edge can form. The invariant test asserts a
  node/edge in A is invisible, immutable, untraversable, and unlinkable from B (3 tests).
- **III. Authorization — node/edge RBAC (NON-NEGOTIABLE)** — PARTIAL/MODELED. This package makes workspace
  context explicit in the application layer (the precondition RBAC builds on) but does NOT itself enforce
  roles or abilities — there is no `PolicyService` call in graph-core. Role/ability enforcement is the
  route tier's responsibility (sync-server + a later permissions package). Recorded honestly here: the
  commit title cites Article III for the workspace-explicitness it establishes, not for role enforcement,
  which is out of scope for this feature.
- **X. Clean / hexagonal architecture** — PASS. The domain (`src/domain/*`) and the application service
  (`src/application/graph-service.ts`) have zero infrastructure dependency — they depend only on the
  `NodeRepository`/`EdgeRepository` ports. The Postgres adapters live behind those ports in
  `src/infrastructure/*` and are the only code that imports `pg`'s `Pool`. The impact logic is pure and
  framework-agnostic. Strict TypeScript throughout; boundary validation is the JSON-schema-subset node
  validator. This is textbook ports-and-adapters.

**Named-invariant test**: this feature ships its own real invariant test —
`packages/graph-core/src/tenant-isolation.invariant.test.ts` (the `TENANT-ISOLATED` suite, 3 tests). It
runs in the Vitest `invariants` project and skips cleanly when `TEST_DATABASE_URL` is unset.

Not touched by this feature (no gate impact): IV CRDT correctness, V Temporal & append-only (the
triggers it relies on are owned by `001`), VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE,
IX API & error discipline (no HTTP surface here — the typed `ValidationFailedError`/`NotFoundError` it
throws are mapped to envelopes by the route tier later).

## Project Structure

### Documentation (this feature)

```text
specs/004-graph-core/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/ — the data model is the `nodes`/`edges` tables from `001`,
the domain types are in the package, and there was no open research question.)

### Source Code (repository root) — real monorepo paths

```text
packages/graph-core/
├── package.json                                     # @novaflow/graph-core; deps: @novaflow/database, @novaflow/shared-kernel
├── tsconfig.json                                    # extends tsconfig.base.json; node types
├── tsup.config.ts                                   # ESM build, dts, target node20
└── src/
    ├── index.ts                                     # public barrel: service, registries, impact, ports, types, Pg repos
    ├── domain/
    │   ├── types.ts                                 # GraphNode, GraphEdge, Create*Input, NodeQuery, ID, Properties
    │   ├── node-types.ts                            # NodeTypeRegistry, 7 SYSTEM_NODE_TYPES, PropertySchema, JSON-schema-subset validate()
    │   ├── node-types.unit.test.ts                  # 6 unit tests: defaults, required, enum, pass-through, unknown type, custom register
    │   ├── edge-types.ts                            # EdgeTypeRegistry, 9 SYSTEM_EDGE_TYPES, DEPENDENCY_EDGE_TYPES
    │   ├── impact.ts                                # computeImpact (BFS up/down), toNeedsEdges, Tarjan findCycles
    │   ├── impact.unit.test.ts                      # 6 unit tests: up/down split, full chain, 2-cycle, self-loop, maxDepth, normalize
    │   └── ports.ts                                 # NodeRepository / EdgeRepository interfaces (workspaceId-first)
    ├── application/
    │   ├── graph-service.ts                         # GraphService: createNode/getNode/updateNode/deleteNode/query/linkNodes/outgoing/incoming/impact
    │   └── graph-service.integration.test.ts        # 5 DB-backed tests (skipIf !hasTestDb)
    ├── infrastructure/
    │   ├── pg-node-repository.ts                    # PgNodeRepository — every query workspace_id + deleted IS NULL
    │   ├── pg-edge-repository.ts                    # PgEdgeRepository — outgoing/incoming/byType, all workspace-scoped
    │   └── rows.ts                                  # NodeRow/EdgeRow ↔ domain mappers, NODE_COLUMNS/EDGE_COLUMNS
    └── tenant-isolation.invariant.test.ts           # NAMED INVARIANT — TENANT-ISOLATED (3 tests, DB-backed)
```

Also touched: `pnpm-lock.yaml` (workspace links for the new package).

**Structure Decision**: A new framework-agnostic library package in the existing monorepo, in clean
`domain/ → application/ → infrastructure/` order. The domain and the `GraphService` know nothing of
Postgres; the `Pg*Repository` adapters are the only `pg`-aware code and sit behind the
`NodeRepository`/`EdgeRepository` ports. The pure impact module is isolated for database-free unit
testing. The package exports a single barrel (`src/index.ts`) so consumers (the sync-server, later edge
API) import from `@novaflow/graph-core`.

## Complexity Tracking

No constitutional deviations. The feature introduces one new package along the established hexagonal
pattern, no new runtime dependency (the JSON-schema-subset validator and the Tarjan SCC are hand-written
to keep the domain pure and dependency-light — a deliberate, constitution-aligned simplification, not a
deviation), no migration, and no new architectural pattern. Complexity Tracking is therefore not
applicable.
