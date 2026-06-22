# Feature Specification: Graph, NovaQL & CRDT HTTP Routes

**Feature Branch**: `007-sync-rest`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Mount the real product API on the Fastify sync-server platform — graph node/edge CRUD, impact analysis, NovaQL query, and CRDT document ops — under `/v1`, all behind an authenticated principal, with workspace isolation and machine-readable errors (PRD §6.1–6.2, §7; gap analysis: turn the built domain packages into a reachable HTTP surface)."

## User Scenarios & Testing *(mandatory)*

<!--
  By 007 the domain is built but unreachable: 004-graph-core has nodes/edges/impact, 005-novaql has a
  query engine, 006-crdt-core has the Yjs op-log, and 003-api-platform has the Fastify shell (envelope,
  error mapping, idempotency, header-resolved principal) — but no route connects them. This feature is the
  HTTP boundary: it mounts the graph, NovaQL, and CRDT services onto the existing app so any client (web,
  mobile, integration test) can drive the real product over `/v1`. It adds no domain logic — it wires and
  guards.
-->

### User Story 1 - Drive the graph over HTTP (Priority: P1)

A workspace member (or any internal client) needs to create, read, update, and soft-delete graph nodes,
link nodes with typed edges, and read a node's dependency impact — entirely over HTTP, scoped to their
workspace. Today the `GraphService` (create/get/update/delete/link/impact) exists in
`@novaflow/graph-core` but has no route in front of it; the only HTTP surface is `/v1/health`.

**Why this priority**: This is the foundational unlock — without graph routes there is no product API at
all. Every other client, view, and downstream epic (the web SPA, mobile, NovaQL-backed dashboards) is
blocked until the graph half of the model is reachable over `/v1`. It is the MVP of "the sync-server is
the product API," not just a health check.

**Independent Test**: With a workspace seeded, `POST /v1/nodes` to create a `Task`, `GET /v1/nodes/:id`
to read it back, `PATCH` it, `POST /v1/edges` to link two nodes, `GET /v1/nodes/:id/impact` to see the
linked node upstream, then `DELETE` the node and confirm a subsequent `GET` returns 404 — all in the
standard `{ data, meta }` envelope, all scoped to the caller's workspace.

**Acceptance Scenarios**:

1. **Given** an authenticated member of workspace W, **When** they `POST /v1/nodes` with `{ type: "Task",
   properties: { title: "Ship" } }`, **Then** the response is `201` with a `{ data, meta }` envelope whose
   `data` is the created node (server-assigned `id`, `workspaceId` = W, validated `properties` including
   the type's defaults, e.g. `status: "open"`).
2. **Given** a node created in W, **When** the member `GET /v1/nodes/:id`, **Then** the response is `200`
   with the node in the envelope; **When** they `PATCH /v1/nodes/:id` with `{ properties: { status:
   "done" } }`, **Then** `data.properties.status` is `"done"` (merged, type-validated).
3. **Given** the member `DELETE /v1/nodes/:id`, **Then** the response is `204` with no body (soft delete);
   **When** they `GET /v1/nodes/:id` afterwards, **Then** the response is `404` `NOT_FOUND`.
4. **Given** two nodes A and B in W, **When** the member `POST /v1/edges` with `{ from: A, to: B, type:
   "depends_on" }`, **Then** the response is `201` with the created edge in the envelope, and `GET
   /v1/nodes/A/impact` lists B upstream.
5. **Given** a `POST /v1/nodes` body that omits the required `type`, or includes an unknown top-level
   property, **When** the route is called, **Then** the server returns `422` `VALIDATION_FAILED` from the
   Fastify body schema — never a `500`.

---

### User Story 2 - Query the graph with NovaQL over HTTP (Priority: P1)

A workspace member needs to run a NovaQL query — filter tasks, sort, aggregate, traverse edges, resolve
`me()` to themselves — against their workspace and get the matched nodes back over HTTP. The NovaQL lexer,
parser, planner, and executor exist in `@novaflow/novaql`, but there is no route to submit a query string.

**Why this priority**: NovaQL is the read model that powers every list, board, and dashboard. A graph
platform whose query language is only callable in-process is not usable by a client. This is P1 alongside
the graph CRUD: together they make the workspace both writable and queryable over `/v1`.

**Independent Test**: As a member of workspace W with some `Task` nodes, `POST /v1/query` with `{ query:
"tasks(filter: {title: \"A\"})" }` and confirm `data.nodes` contains exactly the matching tasks; submit a
deliberately malformed query and confirm a `422` `PARSE_ERROR` (never a `500`).

**Acceptance Scenarios**:

1. **Given** workspace W with tasks titled A and B, **When** the member `POST /v1/query` with `{ query:
   "tasks(filter: {title: \"A\"})" }`, **Then** the response is `200` with `data.nodes` = exactly the A
   task (the query runs scoped to W).
2. **Given** a query containing `me()` (e.g. `tasks(filter: {assignee: me()})`), **When** it runs, **Then**
   `me()` resolves to the calling principal's identity (the route passes the principal into the query
   context), not to an arbitrary or anonymous value.
3. **Given** a syntactically malformed query (e.g. `tasks(filter: {` with an unclosed brace), **When** the
   member `POST /v1/query`, **Then** the response is `422` with `error.code` `PARSE_ERROR` — never a `500`.
4. **Given** a member of workspace V querying `tasks()`, **When** workspace W also has tasks, **Then**
   `data.nodes` contains only V's tasks (zero of W's) — the query is workspace-isolated.

---

### User Story 3 - Sync collaborative documents over HTTP (Priority: P2)

A collaborative client needs to commit binary CRDT update ops to a document, read back the merged document
state, and pull the ops appended since a known point — over HTTP, with ops carried as base64 so they
survive JSON transport. The Yjs adapter, op-log store, snapshotting, and `CrdtService` exist in
`@novaflow/crdt`, but there is no route to commit or fetch ops.

**Why this priority**: Real-time collaborative editing (docs, rich-text fields) rides these endpoints.
It is P2 only because graph CRUD and NovaQL (P1) are the prerequisite product surface; CRDT sync layers
real-time collaboration on top once the workspace is reachable. On its own it still delivers a working,
mergeable document-sync API.

**Acceptance Scenarios**:

1. **Given** an authenticated member and a document id, **When** they `POST /v1/docs/:docId/ops` with `{
   op: <base64 Yjs update>, clientId: "c1" }`, **Then** the response is `201` with the stored op echoed
   back (its `op` re-encoded base64, plus server-assigned `serverSeq`/`lamport`/`created`).
2. **Given** an op has been committed to a document, **When** the member `GET /v1/docs/:docId`, **Then**
   the response is `200` with `{ docId, state: <base64 encoded doc state>, throughSeq }`; decoding `state`
   and applying it to a fresh Yjs doc reproduces the committed content.
3. **Given** several ops committed to a document, **When** the member `GET /v1/docs/:docId/ops?since=N`,
   **Then** the response is the ops with `serverSeq > N`, each `op` base64-encoded, in order — enabling a
   client to catch up from its last known sequence.
4. **Given** `?since` is omitted or non-numeric, **When** the member `GET /v1/docs/:docId/ops`, **Then**
   the server defaults `since` to `0` (all ops) rather than erroring.

---

### Edge Cases

- **Unauthenticated request**: any `/v1` graph/query/doc route called without a resolvable principal (no
  `x-account-id` + `x-workspace-id`) is rejected with `401` `UNAUTHORIZED` by `requirePrincipal`, before
  any handler logic runs.
- **Cross-workspace access**: a node created as workspace W is not readable, queryable, patchable, or
  deletable as workspace V — a cross-workspace `GET`/`PATCH`/`DELETE` returns `404` (the node is not found
  in V's scope) and a cross-workspace `tasks()` query returns an empty node set. This is the named safety
  invariant (API-TENANT-SCOPE).
- **Malformed request body**: a body missing a required field, or with an unknown top-level property
  (`additionalProperties: false`), is rejected with `422` `VALIDATION_FAILED` by the Fastify schema — never
  a `500`.
- **Malformed NovaQL**: a syntactically invalid query string yields `422` `PARSE_ERROR` (the parser's
  precise error), never a `500`.
- **Unknown node id**: `GET`/`PATCH`/`DELETE` on a non-existent (or other-workspace) node id yields `404`
  `NOT_FOUND` from the domain service, mapped to the error envelope.
- **Non-numeric `?since`**: `GET /v1/docs/:docId/ops?since=abc` coerces to `0` (lists all ops) rather than
  erroring, because the handler guards with `Number.isFinite`.
- **Document with no ops yet**: `GET /v1/docs/:docId` on a never-written document returns an empty/initial
  state with `throughSeq` `0` rather than a not-found error.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST expose `POST /v1/nodes` to create a graph node in the caller's workspace, taking
  `{ type, properties?, id? }`, returning `201` with the created node in the `{ data, meta }` envelope; the
  node's `workspaceId` MUST come from the resolved principal, never the request body.
- **FR-002**: System MUST expose `GET /v1/nodes/:id` to read a node in the caller's workspace, returning it
  in the envelope, and `404` `NOT_FOUND` when the id is absent from that workspace.
- **FR-003**: System MUST expose `PATCH /v1/nodes/:id` taking `{ properties }` to merge-update a node's
  properties (type-validated) in the caller's workspace, returning the updated node; absent id → `404`.
- **FR-004**: System MUST expose `DELETE /v1/nodes/:id` to soft-delete a node in the caller's workspace,
  returning `204` with no body; absent id → `404`.
- **FR-005**: System MUST expose `GET /v1/nodes/:id/impact` to return the node's dependency impact
  (upstream / downstream / cycles) computed by the graph service, in the envelope, scoped to the caller's
  workspace.
- **FR-006**: System MUST expose `POST /v1/edges` taking `{ from, to, type, properties? }` to create a
  directed typed edge between two nodes in the caller's workspace, returning `201` with the created edge;
  endpoint existence and edge-type validity are enforced by the graph service.
- **FR-007**: System MUST expose `POST /v1/query` taking `{ query }` to run a NovaQL query against the
  caller's workspace, returning the query result (`data.nodes`, plus aggregates/etc. as produced by the
  executor) in the envelope.
- **FR-008**: The `POST /v1/query` route MUST resolve NovaQL `me()` to the calling principal by passing the
  principal's identity into the query context (`makeContext(principal.accountId, systemClock)`).
- **FR-009**: A malformed NovaQL query MUST surface as `422` `PARSE_ERROR` (the parser's precise error),
  never a `500`.
- **FR-010**: System MUST expose `POST /v1/docs/:docId/ops` taking `{ op (base64), clientId }` to commit a
  binary CRDT update op to a document in the caller's workspace, returning `201` with the stored op echoed
  back (its `op` re-encoded base64).
- **FR-011**: System MUST expose `GET /v1/docs/:docId` to return the merged document state as base64 plus
  `throughSeq`, reconstructed from the op-log (latest snapshot + ops-since) by the CRDT service.
- **FR-012**: System MUST expose `GET /v1/docs/:docId/ops?since=N` to return the ops with `serverSeq > N`
  (each `op` base64-encoded), defaulting `since` to `0` when omitted or non-numeric.
- **FR-013**: Every `/v1` graph/query/doc route MUST require an authenticated principal via
  `requirePrincipal`, rejecting an unauthenticated request with `401` `UNAUTHORIZED` before handler logic.
- **FR-014**: Every route MUST scope its operation to the caller's workspace (from the resolved principal),
  so workspace W's data is never readable, queryable, patchable, or deletable as workspace V.
- **FR-015**: Every write route (`POST /v1/nodes`, `PATCH /v1/nodes/:id`, `POST /v1/edges`, `POST
  /v1/query`, `POST /v1/docs/:docId/ops`) MUST validate its request body with a Fastify JSON schema
  (`additionalProperties: false`, required fields declared), so a malformed body yields `422`
  `VALIDATION_FAILED` — never a `500`.
- **FR-016**: Every successful response MUST use the shared `{ data, meta }` envelope; every error MUST be
  a machine-readable `{ error: { code, message, details? }, meta }` envelope under `/v1` versioning,
  reusing the platform's error handler.
- **FR-017**: CRDT ops MUST cross the JSON HTTP boundary as base64 (Yjs binary updates), encoded on the way
  out and decoded on the way in, so collaborative edits stay binary end-to-end (no hand-built ops).
- **FR-018**: Routes MUST be registered onto the existing Fastify app only when a database pool is present
  (`registerRoutes(app, pool)` is called inside the `if (deps.pool)` branch), so a pool-less app exposes
  only `/v1/health`.

### Key Entities *(include if feature involves data)*

- **Node** (graph node): a workspace-scoped entity (`id`, `type`, `workspaceId`, validated `properties`,
  soft-delete marker). Created/read/updated/deleted via `/v1/nodes`; the subject of impact analysis.
- **Edge** (graph edge): a directed, typed relationship between two nodes (`from`, `to`, `type`,
  `properties`), workspace-scoped. Created via `/v1/edges`; consumed by impact and NovaQL traversal.
- **Impact result**: a derived (not stored) view of a root node — `upstream`, `downstream`, and `cycles` —
  computed by the graph service and returned by `/v1/nodes/:id/impact`.
- **NovaQL query**: a query string submitted to `/v1/query`, parsed/planned/executed against the workspace;
  its result carries the matched `nodes` (and aggregates). `me()` resolves to the calling principal.
- **CRDT document**: a Yjs document addressed by `docId`, whose state is reconstructed from an append-only
  op-log (`serverSeq`, `lamport`, `clientId`, `created`). Synced via `/v1/docs/:docId(/ops)`.
- **Principal**: the resolved caller (`accountId`, `workspaceId`, `role`) — in 007 a dev/test header
  stand-in (`x-account-id` / `x-workspace-id` / `x-role`), isolated in the app's `onRequest` hook and
  read by routes only through `requirePrincipal`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A workspace member can create, read, update, link, compute impact on, and soft-delete a node
  end-to-end over `/v1` in a single sequence of requests, each returning the standard envelope — where
  before 007 the only reachable route was `/v1/health`.
- **SC-002**: 100% of cross-workspace access attempts are denied: a node created as workspace W returns
  `404` on `GET`/`PATCH`/`DELETE` as workspace V, and a `tasks()` query as V returns 0 of W's nodes
  (proven by the API-TENANT-SCOPE invariant test).
- **SC-003**: 100% of unauthenticated `/v1` graph/query/doc requests return `401` (no handler side effects);
  0% leak data to an unauthenticated caller.
- **SC-004**: 100% of malformed request bodies (missing required field / unknown property) and malformed
  NovaQL queries return a typed `422` (`VALIDATION_FAILED` / `PARSE_ERROR`); 0% return a `500`.
- **SC-005**: A CRDT op committed via `POST /v1/docs/:docId/ops` is recoverable: decoding the base64 `state`
  from `GET /v1/docs/:docId` into a fresh Yjs doc reproduces the committed content exactly (proven by the
  routes integration test).
- **SC-006**: The full feature ships gate-green — `pnpm turbo run typecheck lint build` plus the Vitest
  `unit` / `integration` / `invariants` projects — with the suite reported green at merge.

## Assumptions

- Authentication is the dev/test header stand-in (`x-account-id` / `x-workspace-id` / `x-role`) resolved in
  the app's `onRequest` hook (003-api-platform); real WebAuthn/SSO (PRD §11) is deferred and would replace
  the principal-resolution hook without touching these routes. Routes read the principal only via
  `requirePrincipal`.
- The graph, NovaQL, and CRDT domain logic already exists in `@novaflow/graph-core`, `@novaflow/novaql`,
  and `@novaflow/crdt` (features 004/005/006); 007 adds no new domain logic, persistence, or migration — it
  is the HTTP boundary that wires and guards those services.
- The error envelope, error-to-status mapping (domain errors, Fastify validation → 422, not-found → 404),
  and idempotency middleware come from 003-api-platform's `registerErrorHandler` / `registerIdempotency`
  and are reused unchanged.
- CRDT ops cross the boundary as base64 because Yjs updates are binary and the transport is JSON; clients
  produce ops with the `@novaflow/crdt` adapter, never by hand.
- The `/v1/docs` routes resolve `docId` from the path and `clientId` from the body; the principal supplies
  `workspaceId` for the commit. Document-level RBAC beyond `requirePrincipal` + workspace scoping is not
  introduced by this feature.
- Authorization in 007 is coarse: `requirePrincipal` (authenticated, workspace-scoped). Fine-grained
  node/edge RBAC (per-action role gates, per-node ownership) is layered on by later features (e.g. the
  permissions package and 040's `edge:read`/`edge:create` gates), not by 007.
- Safety invariant guarding this feature: **API-TENANT-SCOPE** — a node created as workspace W is not
  readable, queryable, patchable, or deletable as workspace V, proven end-to-end over HTTP by a named
  invariant test (constitution Principles II and IX).
