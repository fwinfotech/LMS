# Feature Specification: Graph Core — Node/Edge Model, Type Registry, Traversal & Impact Analysis

**Feature Branch**: `004-graph-core`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: Build the graph heart of NovaFlow: a workspace-scoped node/edge domain model, a node/edge type registry with system types and JSON-schema-subset validation, dependency impact analysis (upstream/downstream + cycle detection), repository ports with Postgres adapters, and an application service that holds the graph rules. Roadmap feature `004-graph-core`; PRD §5.1 (node/edge model), §6.1 (system types, impact analysis), §8.4 (dependency edges). Constitution Articles I (graph integrity & invariants), II (workspace isolation), III (authorization — modeled here, enforced at the route tier later).

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native: every entity is a node, every relationship an edge. Before this feature the
  database tables (001) and the shared kernel of ids/errors (002) existed, but nothing tied nodes and
  edges into a usable domain: no type validation, no traversal, no impact analysis, no service. This
  feature is the `@novaflow/graph-core` package — the graph heart that every downstream query, route,
  and view depends on. It ships pure-domain logic, repository ports, Postgres adapters, and a
  workspace-scoped application service, with the tenant-isolation invariant as its trust spine.
-->

### User Story 1 - Create and read typed nodes in a workspace (Priority: P1)

An internal caller (a future API route, a connector, a seeding script) needs to create a node of a
known type — a `Task`, `Doc`, `Goal`, `Person` — in a specific workspace, have its properties validated
and defaulted against that type, persist it, read it back by id, query it by type or property, update its
properties, and soft-delete it. Every operation is scoped to one workspace and never touches another.

**Why this priority**: This is the foundation of a graph-native platform. Without a validated, queryable,
workspace-scoped node model nothing else in NovaFlow can store or retrieve an entity. It is the hard
dependency of every later feature (edges, impact, the HTTP API, the web UI).

**Independent Test**: Create a `Task` with only a `title` in workspace A through `GraphService.createNode`,
confirm `status` defaults to `open`, read it back by id, query it by type, update its `status` to `done`,
soft-delete it, and confirm a subsequent read throws not-found — all while a second workspace B sees none
of it.

**Acceptance Scenarios**:

1. **Given** an empty workspace, **When** the caller creates a `Task` node with `properties: { title: 'Ship' }`,
   **Then** the node is persisted with `properties` equal to `{ title: 'Ship', status: 'open' }` (the
   `status` default is applied) and a generated UUIDv7 id.
2. **Given** a created node, **When** the caller calls `getNode(workspaceId, id)`, **Then** the same node
   is returned; **and When** the caller passes a different workspace id, **Then** a `NotFoundError` is thrown.
3. **Given** a `Task` node, **When** the caller updates it with `{ status: 'done' }`, **Then** the merged,
   re-validated properties are persisted and returned; **and When** the caller then soft-deletes it, **Then**
   a subsequent `getNode` throws `NotFoundError` (the row is marked `deleted`, not physically removed).
4. **Given** several nodes of mixed types, **When** the caller queries with `{ type: 'Task' }` or with a
   `propertyEquals` predicate, **Then** only matching, non-deleted nodes in that workspace are returned,
   ordered deterministically by `created ASC, id ASC`, honoring optional `limit`/`offset`.
5. **Given** a create whose required property is missing (a `Task` with no `title`), **When** the caller
   creates it, **Then** a `ValidationFailedError` is thrown with a per-field error map `{ title: 'required' }`
   and nothing is persisted.

---

### User Story 2 - Link nodes with typed edges and traverse them (Priority: P1)

A caller needs to relate two nodes with a directed, typed edge — `A depends_on B`, `A blocks B`,
`A part_of B` — but only if both endpoints exist in the same workspace and the edge type is known. Once
linked, the caller can traverse outgoing and incoming edges from any node, optionally filtered by type.

**Why this priority**: Edges are the other half of "graph-native". A node store without typed,
endpoint-checked, traversable relationships is just a table. Linking and traversal are the substrate for
impact analysis (US3), the edge API, and dependency views.

**Independent Test**: Create two `Task` nodes in a workspace, link them `depends_on`, then read the
outgoing edges of the source (find the edge to the target) and the incoming edges of the target (find the
edge from the source); attempt a link with an unknown edge type and confirm it is rejected; attempt a link
whose endpoints span two workspaces and confirm it is rejected.

**Acceptance Scenarios**:

1. **Given** two existing nodes `a` and `b` in one workspace, **When** the caller links them with
   `type: 'depends_on'`, **Then** an edge is created from `a` to `b` with a generated id and empty
   `properties`, and `outgoing(ws, a, 'depends_on')[0].to === b` and `incoming(ws, b, 'depends_on')[0].from === a`.
2. **Given** a link request with an edge type not in the edge-type registry (e.g. `frobnicate`), **When**
   the caller links, **Then** a `ValidationFailedError` (`Unknown edge type`) is thrown and no edge is created.
3. **Given** a link request whose `from` or `to` node does not exist in the workspace, **When** the caller
   links, **Then** a `NotFoundError` (`Edge endpoints must both exist in the workspace`) is thrown.
4. **Given** one node in workspace A and one in workspace B, **When** the caller (acting in workspace A)
   tries to link them, **Then** the link is rejected because the `to` node is not found in workspace A — no
   cross-workspace edge is ever formed.
5. **Given** a workspace with edges of several types from a node, **When** the caller calls `outgoing`/`incoming`
   without a type filter, **Then** all non-deleted edges in that direction are returned; **and with** a type
   filter, only edges of that type.

---

### User Story 3 - Analyze dependency impact, upstream and downstream, with cycle detection (Priority: P1)

A caller needs to ask, of a given node: what does it (transitively) depend on (upstream), what depends on
it (downstream), and are there any dependency cycles? Two edge types feed this — `depends_on` and `blocks` —
normalized into a single "needs" relation (`A depends_on B` and `B blocks A` both mean "A needs B"). The
analysis is depth-boundable and marks strongly-connected groups as cycles.

**Why this priority**: Dependency impact is the headline graph capability of NovaFlow (PRD §6.1): "if this
slips, what else slips?". It must be correct (a cycle silently treated as a chain would corrupt every
critical-path computation downstream) and pure (unit-testable without a database).

**Independent Test**: Build a chain `A depends_on B depends_on C` in a workspace, ask for the impact of `B`,
and confirm `upstream = [C]` (B needs C) and `downstream = [A]` (A needs B) with no cycles; build a 2-node
cycle and confirm it is reported in `cycles`; confirm a `maxDepth` bound limits the returned set.

**Acceptance Scenarios**:

1. **Given** a chain `A depends_on B depends_on C`, **When** the caller computes impact of `B`, **Then**
   `upstream = [C]`, `downstream = [A]`, and `cycles = []`.
2. **Given** the chain head `A` in `A → B → C → D`, **When** the caller computes impact of `A`, **Then**
   `upstream = [B, C, D]` (everything A transitively needs) and `downstream = []`.
3. **Given** a mutual cycle `A depends_on B` and `B depends_on A`, **When** the caller computes impact,
   **Then** `cycles` contains the strongly-connected component `[A, B]`; **and** a self-loop
   `A depends_on A` is reported as the cycle `[A]`.
4. **Given** a `blocks` edge `X blocks Y`, **When** the relation is normalized, **Then** it contributes the
   needs-edge `Y needs X` (the reverse of a `depends_on`), and `informs`/other edge types contribute nothing
   to impact.
5. **Given** an `ImpactOptions.maxDepth` of 1 on the chain `A → B → C → D`, **When** the caller computes
   impact of `A`, **Then** `upstream = [B]` only (the BFS is depth-bounded), while cycle detection still
   considers the full affected component.
6. **Given** an impact request for a node that does not exist in the workspace, **When** the caller computes
   impact, **Then** a `NotFoundError` is thrown (the root is checked for existence and workspace membership first).

---

### Edge Cases

- **Unknown node type on create**: creating a node whose `type` is not registered throws `ValidationFailedError`
  (`Unknown node type`); it is never silently persisted.
- **Custom / unknown properties**: properties not declared in a type's schema pass through unchanged (the graph
  is intentionally flexible); declared properties are type-checked and defaulted, undeclared ones are kept as-is.
- **Wrong property type**: a declared property supplied with the wrong type (a number where a string is required,
  an out-of-enum string, an unparseable date) is collected into a per-field error map and the whole create/update
  is rejected — no partial write.
- **Soft-deleted rows**: every read, query, update, traversal, and `byType` lookup filters `deleted IS NULL`; a
  soft-deleted node or edge is invisible to all subsequent operations, and updating/deleting it returns not-found.
- **Update of a missing or deleted node**: `updateNode`/`deleteNode` on an id absent from the workspace (wrong
  workspace, never existed, or already deleted) throws `NotFoundError`.
- **Self-loop and multi-node cycles in impact**: both a single-node self-loop and a multi-node strongly-connected
  component are detected (Tarjan) and reported, never mistaken for an acyclic chain.
- **Custom type / custom edge-type registration**: a caller may register additional node types or edge type names
  at runtime; the registries then validate/accept them like system types.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST model a graph node as `{ id, workspaceId, type, properties, created, updated,
  deleted }` and a graph edge as `{ id, workspaceId, from, to, type, properties, created, deleted }`, with
  ids as UUIDs and `deleted` as a nullable soft-delete marker.
- **FR-002**: The system MUST ship a `NodeTypeRegistry` seeded with seven system node types — `Task`, `Epic`,
  `Doc`, `Goal`, `Person`, `Team`, `ExternalObject` — each with a per-property schema (type, required, enum,
  default).
- **FR-003**: On create/update, the system MUST validate a node's properties against its type schema using a
  focused JSON-schema subset supporting `string`, `number`, `boolean`, `date` (ISO-parseable), `enum`, and
  `json` property types, applying declared defaults and rejecting invalid input with a `ValidationFailedError`
  carrying a per-field error map — never persisting a partial or invalid node.
- **FR-004**: The node validator MUST pass through custom/undeclared properties unchanged while validating and
  defaulting declared ones, and MUST reject an unknown node type.
- **FR-005**: The system MUST allow registering additional (custom) node types at runtime via
  `NodeTypeRegistry.register`, after which they validate like system types.
- **FR-006**: The system MUST ship an `EdgeTypeRegistry` seeded with the system edge types `depends_on`,
  `blocks`, `informs`, `created_by`, `part_of`, `mentions`, `assigned_to`, `child_of`, `relates_to`, and MUST
  allow registering additional edge type names at runtime.
- **FR-007**: The system MUST designate `depends_on` and `blocks` as the dependency edge types that participate
  in impact analysis.
- **FR-008**: `GraphService.createNode` MUST validate and default properties against the node type, generate a
  UUIDv7 id when none is supplied, and persist via the `NodeRepository` port.
- **FR-009**: `GraphService.getNode`/`updateNode`/`deleteNode`/`query` MUST be workspace-scoped: a node created
  in workspace A MUST be unreachable from workspace B by read, query, update, or delete (each returning
  `NotFoundError` where applicable), and `updateNode` MUST re-validate the merged properties.
- **FR-010**: `GraphService.linkNodes` MUST reject an unknown edge type (`ValidationFailedError`) and MUST
  verify that BOTH endpoint nodes exist in the same workspace before creating the edge (`NotFoundError`
  otherwise), preventing any cross-workspace edge.
- **FR-011**: `GraphService.outgoing`/`incoming` MUST return a node's edges in the requested direction within
  the workspace, optionally filtered by edge type, excluding soft-deleted edges.
- **FR-012**: The system MUST compute impact (`computeImpact`) over a normalized "needs" relation, returning
  `{ root, upstream, downstream, cycles }`: `upstream` = nodes the root transitively needs, `downstream` =
  nodes that transitively need the root, via breadth-first traversal, with sorted result arrays.
- **FR-013**: Impact normalization (`toNeedsEdges`) MUST map `A depends_on B` to "A needs B" and `B blocks A`
  to "A needs B" (reversing `blocks`), and MUST ignore all non-dependency edge types.
- **FR-014**: Impact analysis MUST detect dependency cycles using Tarjan's strongly-connected-components
  algorithm — reporting components of size ≥ 2 and single-node self-loops — over the affected component, and
  MUST NOT loop infinitely on cyclic input.
- **FR-015**: Impact traversal MUST honor an optional `maxDepth` bound on the upstream/downstream BFS, while
  cycle detection considers the full affected component regardless of depth.
- **FR-016**: `GraphService.impact` MUST first assert the root node exists in the workspace (`NotFoundError`
  otherwise), then load the workspace's `depends_on` and `blocks` edges, normalize them, and compute impact —
  never reading dependency edges from another workspace.
- **FR-017**: The domain MUST be persistence-agnostic: `NodeRepository` and `EdgeRepository` are ports
  (interfaces) whose every method takes `workspaceId` as its first scoping concern; `GraphService` depends only
  on those ports, never on a concrete database.
- **FR-018**: `PgNodeRepository` and `PgEdgeRepository` MUST implement the ports against PostgreSQL such that
  EVERY query is filtered by `workspace_id` AND `deleted IS NULL`; node queries support type and jsonb
  `properties->>` property-equality predicates with deterministic ordering and optional `limit`/`offset`.
- **FR-019**: The package MUST export its public surface (`GraphService`, the registries and system type
  constants, the impact functions and types, the repository ports, the row/domain types, and the Pg
  repositories) from a single `index.ts` barrel.

### Key Entities *(include if feature involves data)*

- **GraphNode**: an entity in the workspace graph — `id` (UUID), `workspaceId` (UUID), `type` (e.g. `Task`),
  `properties` (validated/defaulted jsonb), and `created`/`updated`/`deleted` timestamps. Read, queried,
  updated, and soft-deleted only within its workspace.
- **GraphEdge**: a directed, typed relationship between two nodes — `id`, `workspaceId`, `from`, `to`, `type`
  (e.g. `depends_on`), `properties`, `created`, `deleted`. Both endpoints must live in the same workspace.
- **NodeTypeDefinition / PropertySchema**: a node type's name and its per-property schema (`type`, `required`,
  `enum`, `default`); the seven system types are `Task`, `Epic`, `Doc`, `Goal`, `Person`, `Team`,
  `ExternalObject`.
- **Edge type**: a relationship label; nine system edge types ship, of which `depends_on` and `blocks` are the
  dependency types feeding impact.
- **NeedsEdge / ImpactResult**: the normalized dependency relation (`from` = dependent, `to` = what it needs)
  and the derived (not stored) impact view of a root node — `upstream`, `downstream`, and `cycles`
  (strongly-connected groups).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A caller can create a typed node, read it back, query it, update it, and soft-delete it through
  `GraphService` with 100% of operations scoped to a single workspace and 0% leakage across workspaces.
- **SC-002**: 100% of invalid node creates/updates (unknown type, missing required property, wrong property
  type, out-of-enum value) are rejected with a typed `ValidationFailedError` and 0% are partially persisted.
- **SC-003**: A node/edge created in workspace A is unreachable from workspace B across all eight access
  paths — read, query, update, delete, outgoing traversal, incoming traversal, impact, and cross-workspace
  link — proven by the package's named tenant-isolation invariant (3 invariant tests).
- **SC-004**: Impact analysis returns correct upstream/downstream sets for acyclic chains and correctly marks
  every cycle (multi-node SCCs and self-loops), with `maxDepth` bounding the traversal — proven by the impact
  unit suite.
- **SC-005**: The graph-core suite is green: 5 GraphService integration tests, 6 impact unit tests, 6 node-type
  unit tests, and 3 tenant-isolation invariant tests, all skipping DB-backed cases cleanly when
  `TEST_DATABASE_URL` is unset.

## Assumptions

- The `nodes`, `edges`, and `workspaces` tables (with `workspace_id`, jsonb `properties`, `deleted` soft-delete,
  and append-only/temporal triggers) already exist from `001-database-foundation`; this feature builds the
  domain/service on top and adds no migration.
- The shared kernel (`@novaflow/shared-kernel`) already provides `uuidv7`, `ValidationFailedError`, and
  `NotFoundError`; this feature reuses them and defines no new error types.
- The `@novaflow/database` package already provides the `Pool` type and the test harness (`createTestPool`,
  `applyMigrations`, `resetDatabase`, `hasTestDb`); the Pg repositories and DB-backed tests depend on it.
- Property validation deliberately uses a small hand-written JSON-schema subset (no `ajv` dependency) kept pure
  and dependency-light; it can be swapped for full JSON-schema later if needed.
- Authorization (Article III) is modeled here only insofar as every operation is explicitly workspace-scoped;
  role/ability enforcement is the responsibility of the route tier (sync-server) and a later permissions
  package, not graph-core.
- A richer query planner (NovaQL, feature 005) will build on `NodeQuery`; this feature ships only shallow
  type + property-equality predicates.
- Safety invariant guarding this feature: **TENANT-ISOLATED** — graph data in workspace A is never reachable
  from workspace B by read, query, update, delete, traversal, impact, or cross-workspace link, proven by the
  named invariant test `packages/graph-core/src/tenant-isolation.invariant.test.ts` (constitution
  Principles I and II).
