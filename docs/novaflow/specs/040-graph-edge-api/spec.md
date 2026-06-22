# Feature Specification: Graph Edge API & Dependency Visualization

**Feature Branch**: `040-graph-edge-api`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Graph Edge API & Dependency Visualization — expose edge reading over HTTP, add edge-creation affordances to the web UI, and make impact results navigable. This is §6 steps 1-2 of the gap analysis: the headline 'make the graph visible' unlock."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native: every entity is a node, every relationship an edge. Today the edge half of
  the graph is unreachable — there is no route to read edges, no UI to create them, and impact results
  surface only counts. These three slices, each independently shippable, turn "graph-native" from an
  internal claim into a visible product.
-->

### User Story 1 - Read the relationships in the graph (Priority: P1)

A workspace member (or any internal client: the CPM dashboard, the dependency panel, a future view)
needs to read the edges of a given type in the current workspace so the relationships that make NovaFlow
a graph become observable. Today only `POST /v1/edges` exists; the edge data that powers dependency
analysis, critical path, and the link UI cannot be fetched at all over HTTP, even though the underlying
repository can already return edges by type.

**Why this priority**: This is the smallest change with the largest unlock (gap analysis §6 step 1). It
is a hard dependency of every other story here (the link UI must re-read edges, navigable impact lists
relationships) and of downstream epics (CPM dashboard, dependency views). Without it the edge half of a
graph platform stays invisible — a blocker, not a nicety.

**Independent Test**: Seed a workspace with several edges of a known type (e.g. `depends_on`), call the
new read route filtered by that type, and confirm exactly those edges (and no edges of other types or
other workspaces) come back in the standard envelope. Delivers value on its own: any client can now
enumerate relationships.

**Acceptance Scenarios**:

1. **Given** a workspace containing three `depends_on` edges and two `blocks` edges, **When** the member
   requests edges of type `depends_on`, **Then** the response is a `{ data, meta }` envelope whose `data`
   is an array of exactly the three `depends_on` edges, each with its `id`, `from`, `to`, `type`, and
   `properties`.
2. **Given** two workspaces each containing `depends_on` edges, **When** a member of workspace A requests
   `depends_on` edges, **Then** only workspace A's edges are returned and none of workspace B's edges
   appear (workspace isolation).
3. **Given** a workspace with no edges of the requested type, **When** the member requests that type,
   **Then** the response is a `200` with an empty `data` array (not an error and not a 500).
4. **Given** a request that omits the required type filter or supplies an empty/blank type, **When** the
   route is called, **Then** the server returns a machine-readable validation error (4xx with an
   `error.code`), never a 500.
5. **Given** a soft-deleted edge of the requested type, **When** the member requests that type, **Then**
   the deleted edge is excluded from `data`.

---

### User Story 2 - Create relationships from the web UI (Priority: P1)

A workspace member viewing a node wants to link it to another node — declare that this task *depends on*
another, *blocks* another, or otherwise relate two entities — directly from the web app. Today the web
app has zero edge-creation call sites; the only way to create an edge is a raw API call. The client
library already exposes `createEdge` with offline-queue and idempotency support; this story wires a
human-usable affordance to it.

**Why this priority**: This is the gap analysis's explicit Blocker. A graph platform where the user
cannot create a relationship is not graph-native in practice. Paired with Story 1 it makes the graph both
creatable and readable — the core "make the graph visible" deliverable (§6 step 2).

**Independent Test**: From a node's inspector in the web app, use the link affordance to relate it to
another node of a chosen edge type, then confirm a new edge exists by reading edges of that type
(Story 1) and that the relationship renders in the UI without a manual refresh.

**Acceptance Scenarios**:

1. **Given** a member viewing a node in the inspector, **When** they open the link affordance, choose a
   target node and an edge type, and confirm, **Then** an edge is created from the viewed node to the
   target with that type, and the UI reflects the new relationship without a full page reload.
2. **Given** the member lacks the role required to create edges, **When** they view the node, **Then** the
   link affordance is hidden or disabled (client affordance only), and any attempted create is rejected
   by the server with an authorization error code.
3. **Given** the client is offline when the member confirms a link, **When** connectivity returns, **Then**
   the edge is created exactly once on the server (idempotency-keyed replay), with no duplicate edge.
4. **Given** the member tries to confirm a link without selecting a target or a type, **When** they
   confirm, **Then** the affordance blocks submission and shows an inline validation message; no request
   is sent.
5. **Given** the server rejects the create (e.g. invalid target, validation error), **When** the response
   returns, **Then** the UI renders an error banner with the machine-readable message and does not
   blank-screen.

---

### User Story 3 - Navigate the graph from impact results (Priority: P2)

A workspace member inspecting a node sees its impact — what it depends on (upstream) and what depends on
it (downstream). Today the inspector renders only the *counts* (`upstream.length`, `downstream.length`),
even though the impact endpoint already returns the full upstream/downstream id arrays. This story makes
each affected node id a clickable link that re-targets the inspector to that node, letting the member
walk the dependency graph hop by hop.

**Why this priority**: High value, small effort (§6 step 2, "navigable impact"). It depends on no new
backend work — the ids are already fetched. It is P2 only because Stories 1 and 2 establish the
read/create foundation; on its own it still delivers a visible, traversable graph for existing edges.

**Independent Test**: Open the inspector on a node that has known upstream and downstream dependencies,
confirm the affected node ids render as clickable items, click one, and confirm the inspector re-targets
to that node and shows *its* impact — proving multi-hop graph traversal in the UI.

**Acceptance Scenarios**:

1. **Given** a node with two upstream and three downstream dependencies, **When** the member opens the
   inspector, **Then** the upstream and downstream nodes are listed as individually clickable items
   (not just counts), each identifying the target node.
2. **Given** the impact panel is showing node A's dependencies, **When** the member clicks a downstream
   node B, **Then** the inspector re-targets to B and shows B's own impact (upstream/downstream),
   enabling continued traversal.
3. **Given** a node that participates in a dependency cycle, **When** the member opens the inspector,
   **Then** the cycle is indicated distinctly from plain upstream/downstream so the member is warned, and
   navigating cycle members does not trap the UI in an infinite loop.
4. **Given** a node with no dependencies in either direction, **When** the member opens the inspector,
   **Then** an explicit empty state is shown (e.g. "no dependencies") rather than blank counts.

---

### Edge Cases

- **Unknown / unregistered edge type queried**: an arbitrary string type that matches no edges returns an
  empty `data` array (200), not an error; a malformed/empty type is a validation error (4xx).
- **Self-edge / duplicate edge on create**: attempting to link a node to itself, or re-creating an edge
  that already exists, must be handled deterministically — either rejected with a clear code or
  idempotently no-oped, never silently producing two identical relationships.
- **Target node in another workspace or non-existent**: a create whose `from`/`to` is not a readable node
  in the caller's workspace is rejected with a machine-readable error; no cross-workspace edge is formed.
- **Large fan-out impact**: a node with hundreds of upstream/downstream ids must still render navigably
  (the list remains usable and does not freeze the inspector).
- **Clicking a downstream id whose node was deleted**: navigating to a now-missing node surfaces a clear
  not-found state in the inspector, not a blank screen or crash.
- **Offline read attempt**: requesting edges while offline surfaces a typed error / cached behavior, never
  a blank screen.
- **Concurrent link of the same relationship from two clients**: resolves to exactly one edge (or two
  intentionally distinct edges if the model allows parallel edges), consistent with idempotency.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST expose an HTTP route to read edges of a given type within the caller's
  workspace, returning results in the standard `{ data, meta }` envelope.
- **FR-002**: The edge-read route MUST require the edge type as a filter input and MUST reject a missing,
  empty, or malformed type with a machine-readable validation error code and a 4xx status — never a 500.
- **FR-003**: The edge-read route MUST return only edges belonging to the caller's workspace; edges of
  other workspaces MUST NOT be reachable through it (workspace isolation invariant).
- **FR-004**: The edge-read route MUST exclude soft-deleted edges from results.
- **FR-005**: The edge-read route MUST require an authenticated principal and MUST enforce the role
  required to read edges via the server's authorization layer (server is the sole authority).
- **FR-006**: The edge-read capability MUST be exposed through a thin application-service passthrough
  (`GraphService.edgesByType`) over the existing `EdgeRepository.byType`, adding no new persistence logic.
- **FR-007**: Users MUST be able to create an edge from a node to another node of a chosen edge type via
  an affordance reachable from the node's context (the node inspector) in the web UI.
- **FR-008**: The link affordance MUST let the member select a target node and an edge type, and MUST
  block submission until both are provided, showing inline validation.
- **FR-009**: Edge creation from the UI MUST go through the existing client edge-creation path
  (`client.createEdge`) so that offline queueing and idempotency-keyed exactly-once replay apply.
- **FR-010**: After a successful edge creation, the web UI MUST reflect the new relationship without a
  full page reload (refetch / cache update).
- **FR-011**: The web UI MUST hide or disable the link affordance when the displayed principal's role
  lacks edge-create permission (UI affordance only; the server still enforces).
- **FR-012**: On a rejected edge creation, the web UI MUST render an error banner with the machine-readable
  message and MUST NOT blank-screen.
- **FR-013**: The node inspector MUST render the upstream and downstream affected node ids from an impact
  result as individually identifiable, clickable items, not merely as counts.
- **FR-014**: Clicking an upstream/downstream node in the impact panel MUST re-target the inspector to that
  node and display that node's own impact, enabling hop-by-hop traversal.
- **FR-015**: The inspector MUST visually distinguish nodes that participate in a dependency cycle from
  plain upstream/downstream nodes, and traversal MUST NOT loop infinitely on cyclic graphs.
- **FR-016**: The inspector MUST show an explicit empty state when a node has no upstream and no downstream
  dependencies.
- **FR-017**: Navigating to a node id that no longer exists (deleted / not found) MUST surface a clear
  not-found state in the inspector, not a crash or blank screen.
- **FR-018**: The edge-read route MUST be versioned under `/v1` and MUST emit machine-readable error codes
  consistent with the existing API error discipline.

### Key Entities *(include if feature involves data)*

- **Node** (graph node): any entity in the workspace graph (task, doc, goal, person, etc.). Identified by
  an id, scoped by `workspace_id`. The link affordance relates two nodes; impact traversal re-targets the
  inspector between nodes.
- **Edge** (graph edge): a directed relationship between two nodes — `from`, `to`, a `type`, optional
  `properties`, scoped by `workspace_id`, with a soft-delete marker. The unit read by the new route and
  created by the UI affordance.
- **Edge type**: the relationship label (e.g. `depends_on`, `blocks`, `part_of`, `mentions`). The read
  route filters by it; the link affordance selects it. Dependency-relevant types feed impact analysis.
- **Impact result**: a derived (not stored) view of a root node — `upstream` ids (what the root needs),
  `downstream` ids (what needs the root), and `cycles` (strongly-connected groups). Computed from
  dependency edges; rendered navigably by the inspector.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A workspace member can retrieve all edges of a chosen type for their workspace in a single
  request, with 100% of returned edges belonging to that type and that workspace and 0% leakage from
  other workspaces.
- **SC-002**: A workspace member can create a relationship between two nodes from the web UI in under 30
  seconds without leaving the app or using any external tool, where today the success rate is 0% (no UI
  affordance exists).
- **SC-003**: 100% of malformed edge-read requests (missing / empty type) return a typed 4xx error and 0%
  return a 500.
- **SC-004**: From any node's inspector, a member can reach any directly-impacting or impacted node in one
  click and continue traversing arbitrarily many hops; the number of dependency nodes navigable from the
  inspector goes from 0 (counts only, today) to all of them.
- **SC-005**: An edge link confirmed while offline results in exactly one edge on the server after
  reconnect (no duplicates) in 100% of replay cases.
- **SC-006**: No UI surface in this feature blank-screens on error: 100% of error paths (auth, validation,
  not-found, offline) render a banner, boundary, or explicit empty state.

## Assumptions

- The read route is filter-by-type and scoped to the caller's workspace; cross-workspace or
  all-types-at-once reads are out of scope for this epic (type is a required filter, matching the
  existing `EdgeRepository.byType` shape).
- The role required to read edges is the existing edge/graph read permission already modeled in the
  authorization layer; no new role or permission grammar is introduced here.
- Edge creation reuses the existing `POST /v1/edges` server route and the existing `client.createEdge`
  offline/idempotency plumbing; this epic adds no new write endpoint and no new persistence.
- The set of selectable edge types in the link affordance is drawn from the system's known edge types;
  free-form arbitrary edge types in the UI are out of scope for v1 (the server still accepts them via the
  raw API).
- Navigable impact reuses the existing impact endpoint, which already returns full upstream/downstream id
  arrays and cycle groups; no backend change is required for Story 3.
- Per-node ownership enforcement on edge create (the unenforced `created_by` gap) is out of scope for this
  epic and tracked separately; this epic relies only on the existing coarse `edge:create` authorization.
- Node discovery for choosing the link target reuses the existing in-app node listing/selection; a
  dedicated search box is out of scope (covered by a later search epic).
- Mobile (React Native) link/navigation affordances are out of scope for v1; web is the target surface.
- Safety invariant guarding this feature: **edge reads never cross workspace boundaries** — the
  edge-by-type read returns only edges whose `workspace_id` matches the caller's, proven by a named
  invariant test (constitution Principles I and II).
