# Feature Specification: Backend Analytics Service — Forecasting API, CFD & Aging-WIP

**Feature Branch**: `048-backend-analytics-forecasting`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Backend Analytics Service: Forecasting API, CFD & Aging-WIP. All analytics compute in the browser today (insights-view.tsx imports @novaflow/forecasting + lib/insights, runs in-component) → mobile and large datasets get nothing and a second client must re-implement the math. Add a backend forecasting route + a SHARED analytics DTO/contract; add the missing CFD (cumulative flow) and aging-WIP metrics (forecast.ts has only Monte-Carlo/cycle-time/throughput)."

## User Scenarios & Testing *(mandatory)*

NovaFlow's delivery analytics (Monte-Carlo completion forecast, cycle-time percentiles, weekly
throughput) are computed **entirely in the browser**: the web `InsightsView` fetches every task node and
runs `@novaflow/forecasting` + `apps/web/src/lib/insights.ts` in-component. Consequences observed in the
codebase: (1) the mobile app has no equivalent and gets nothing; (2) a workspace with a large task graph
must ship every node to the client before any number appears; (3) the derivation logic (backlog,
throughput-by-period, cycle-times) lives only in the web app, so any second client must re-implement the
math; and (4) two metrics product expects — **cumulative flow (CFD)** and **aging work-in-progress
(aging-WIP)** — do not exist anywhere (`forecast.ts` has only Monte-Carlo, cycle-time, throughput).

This feature moves the *computation* to the sync-server behind a versioned analytics route, defines a
**shared, typed analytics contract (DTO)** that every client reads, and adds the missing CFD and
aging-WIP metrics to the shared analytics domain so all clients render identical numbers.

### User Story 1 - Server-computed forecast & delivery metrics over the API (Priority: P1)

A planner opens the Insights screen on web (or mobile). Instead of downloading every task node and
running the math locally, the client calls one analytics endpoint with the workspace context and the
target node type/collection, and receives a single `{ data, meta }` payload containing the forecast,
cycle-time percentiles, and throughput — already computed server-side from the workspace's graph.

**Why this priority**: This is the core of the epic — without a backend route that returns the existing
metrics, mobile gets nothing, large datasets stay client-bound, and the duplicated-math problem persists.
Every other story builds on the route + shared contract this one introduces.

**Independent Test**: Seed a workspace with task nodes whose `status`/`created`/`updated` produce known
completions, call the analytics endpoint, and assert the returned forecast P50/P85, cycle-time P50/P85/P95,
and 12-period throughput match the values the existing pure functions produce for the same inputs — with no
task nodes ever leaving the server in the response.

**Acceptance Scenarios**:

1. **Given** a workspace with ≥10 weekly windows containing completed task nodes and a non-empty backlog,
   **When** an authenticated member requests the analytics summary for the `task` collection, **Then** the
   response is a `{ data, meta }` envelope whose `data` contains a forecast (`p50`, `p85`, `samplesUsed`,
   `runs`), cycle-time stats (`p50`, `p85`, `p95`, `count`), and a throughput series — and the raw task
   nodes are NOT included in the response.
2. **Given** the same workspace, **When** the analytics summary is requested twice with the same `now`/seed
   inputs, **Then** both responses are byte-for-byte equal (deterministic given inputs).
3. **Given** a workspace with fewer than 10 completed-throughput windows, **When** the analytics summary is
   requested, **Then** the forecast section is reported as unavailable with a machine-readable reason
   (e.g. `INSUFFICIENT_HISTORY`) rather than an error/500, and the other metrics still return.
4. **Given** an account whose membership role lacks read access to the workspace's nodes, **When** it
   requests the analytics summary, **Then** the request is rejected with a typed authorization error and no
   analytics are computed.
5. **Given** a caller targeting workspace B while authenticated for workspace A, **When** the analytics
   summary is requested, **Then** only workspace A's graph is ever read and no workspace B data is reflected
   in the result.

---

### User Story 2 - Shared analytics contract reused by every client (Priority: P1)

A second client (mobile, or a future embed/export) needs the same delivery numbers. Rather than copy the
derivation and result shapes, it imports the shared analytics DTO/contract and the shared derivation
helpers from a domain package, so the request shape, the result shape, and the metric definitions are
defined exactly once.

**Why this priority**: The constitution's "shared core, thin shells" and hexagonal-architecture
principles require client logic to live in shared packages, not be duplicated per platform. Without a
single shared contract, the route and each client drift, defeating the purpose of moving compute to the
server. Co-equal P1 with Story 1 because the route is only valuable if it is consumed through one contract.

**Independent Test**: Import the shared analytics request/response types and derivation helpers from the
domain package in a standalone test (no web/mobile app present) and assert they produce the documented
result shape for a fixed set of node inputs — proving the contract is consumable without re-implementing
anything in a client.

**Acceptance Scenarios**:

1. **Given** the shared analytics package, **When** a client constructs an analytics request, **Then** the
   request and response types are imported from one shared module and validated at the boundary (no
   client-local redefinition of the metric shapes).
2. **Given** the web Insights screen, **When** it renders, **Then** it obtains its numbers from the shared
   contract via the analytics route (or the shared derivation helpers), and the per-app derivation logic in
   `apps/web/src/lib/insights.ts` is no longer the source of the metric math.
3. **Given** the derivation helpers (backlog count, throughput-by-period, cycle-times) live in the shared
   package, **When** both the server route and a client compute the same metric over the same node set,
   **Then** they return identical values.

---

### User Story 3 - Cumulative Flow Diagram (CFD) metric (Priority: P2)

A delivery lead wants to see how many items sat in each workflow status across time (the cumulative-flow
view that reveals WIP build-up and stage bottlenecks). The analytics service returns, per time bucket, the
count of items in each status — a stacked series the client renders as a CFD.

**Why this priority**: CFD is one of the two explicitly missing metrics named by the gap analysis
(Bucket-2 / roadmap 014). It is high-value but depends on the route + contract (P1) existing first, hence
P2.

**Independent Test**: Seed task nodes with known status-transition timing (approximated from
`created`/`updated`/`status`), request the CFD metric for a date range and bucket size, and assert each
bucket reports the correct count per status and that counts behave as CFD requires (the cumulative arrived
count per band is non-decreasing across buckets within the window definition).

**Acceptance Scenarios**:

1. **Given** a workspace whose task nodes carry status values and timestamps, **When** the CFD metric is
   requested for a start/end range and bucket size, **Then** the response returns an ordered series of
   buckets, each with a per-status cumulative count, plus the list of statuses (bands) in display order.
2. **Given** a requested range with no items, **When** the CFD metric is requested, **Then** the response is
   an empty (or all-zero) series, not an error.
3. **Given** an invalid range (end before start) or a non-positive bucket size, **When** the CFD metric is
   requested, **Then** the request is rejected with a precise machine-readable validation error (never a
   500).

---

### User Story 4 - Aging work-in-progress (aging-WIP) metric (Priority: P2)

A team lead wants to spot stale in-flight work: items currently not done, ranked by how long they have
been open. The analytics service returns each in-progress item's age and a distribution/threshold summary
so the client can flag the oldest WIP.

**Why this priority**: Aging-WIP is the second explicitly missing metric named by the gap analysis. Like
CFD it rides on the route + contract, so P2.

**Independent Test**: Seed open (not-done) task nodes with known `created` timestamps relative to a fixed
`now`, request the aging-WIP metric, and assert each returned item's age matches `now - created` and the
summary buckets (age bands) count items correctly.

**Acceptance Scenarios**:

1. **Given** a workspace with not-done task nodes of varying open-duration, **When** the aging-WIP metric is
   requested with a `now`, **Then** the response lists in-progress items with their age (in a documented
   unit) and a summary of how many items fall into each age band.
2. **Given** all items are done, **When** the aging-WIP metric is requested, **Then** the response reports
   zero in-progress items (empty list), not an error.
3. **Given** an item whose timestamps are unparseable or out of order, **When** the aging-WIP metric is
   computed, **Then** that item is excluded from the aging calculation rather than corrupting the result.

---

### Edge Cases

- **Insufficient history**: fewer than 10 throughput windows, or no positive throughput sample, makes the
  Monte-Carlo forecast undefined. The service MUST return a machine-readable "forecast unavailable" reason
  alongside the metrics that *are* computable, never a 500 (mirrors the existing `ValidationFailedError`
  guard in `monteCarloCompletion`).
- **Empty graph**: a workspace with zero matching nodes returns zeroed/empty metrics, not an error.
- **Unparseable / inverted timestamps**: a node whose `created`/`updated` cannot be parsed, or whose
  `updated < created`, is excluded from cycle-time, throughput, CFD, and aging derivations (matching the
  existing `lib/insights.ts` guards), and never throws.
- **Deleted nodes**: soft-deleted nodes (`deleted !== null`) are excluded from backlog and live metrics.
- **Large workspace**: the request must not require all nodes to travel to the client; computation happens
  server-side and only the metric payload is returned.
- **Unknown / custom status values**: statuses other than the configured "done" status are treated as
  in-progress/backlog; CFD bands include every distinct status encountered, in a stable order.
- **Workspace isolation**: an analytics request must read only the caller's workspace graph; a cross-tenant
  request reflects no foreign data.
- **Time zone / `now`**: bucket boundaries derive from an explicit `now`/period input so results are
  reproducible and testable; absent an explicit `now`, the server clock is used.
- **Pathological bucket parameters**: a huge requested bucket count or sub-millisecond bucket size is
  clamped or rejected with a validation error, never allowed to allocate unboundedly.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST expose a versioned analytics endpoint under `/v1` that returns a delivery
  analytics summary for a specified workspace and target node collection/type, using the existing
  `{ data, meta }` envelope and machine-readable error codes.
- **FR-002**: The analytics summary MUST include the existing metrics computed server-side: Monte-Carlo
  completion forecast (`p50`, `p85`, `runs`, `samplesUsed`, distribution), cycle-time percentiles (`p50`,
  `p85`, `p95`, `count`), and per-period throughput series — producing values equal to the current
  `@novaflow/forecasting` pure functions for the same inputs.
- **FR-003**: The system MUST compute analytics on the server from the workspace's node graph and MUST NOT
  require the client to download the underlying node set; the analytics response MUST NOT embed the raw
  nodes.
- **FR-004**: The system MUST define a single shared analytics contract (request DTO + response DTO + metric
  type definitions) in a shared domain package, consumed identically by the server route and every client
  (web and mobile), with no per-client redefinition of the metric shapes.
- **FR-005**: The shared derivation helpers (backlog count, throughput-by-period, cycle-times) MUST live in
  a shared, framework-agnostic package (moved/promoted out of `apps/web/src/lib/insights.ts`) so they are
  reused by the server and any client, and the web Insights screen MUST source its numbers from the shared
  contract/route rather than from app-local math.
- **FR-006**: The system MUST add a Cumulative Flow (CFD) metric returning, for a requested time range and
  bucket size, an ordered series of buckets each carrying a per-status cumulative count, plus the ordered
  list of status bands.
- **FR-007**: The system MUST add an Aging-WIP metric returning each currently-not-done item's open age and
  a summary of items per configurable age band, computed against an explicit `now`.
- **FR-008**: Analytics requests MUST require an authenticated principal and MUST enforce read authorization
  via the server policy layer; a role without node-read access MUST be rejected with a typed authorization
  error before any computation.
- **FR-009**: Analytics computation MUST be scoped to the caller's `workspace_id`; data from another
  workspace MUST never be read or reflected in the result (workspace isolation).
- **FR-010**: When the forecast cannot be computed (insufficient history / no positive throughput sample),
  the system MUST return a machine-readable "forecast unavailable" reason and still return the other
  computable metrics, and MUST NOT return a 500.
- **FR-011**: All analytics request inputs (target collection, time range, bucket size, period count,
  `now`, seed) MUST be validated at the boundary; invalid input MUST produce a precise machine-readable
  validation error, never a 500.
- **FR-012**: Given identical inputs (node set, `now`, period config, and forecast seed), every analytics
  metric MUST be deterministic and reproducible across calls and across clients; the only randomness
  (Monte-Carlo draw) MUST be seedable by the caller.
- **FR-013**: Nodes that are soft-deleted, or whose timestamps are unparseable or inverted, MUST be excluded
  from the relevant derivations and MUST NOT cause an error.
- **FR-014**: The analytics route MUST emit structured request-scoped logging consistent with the
  observability requirements (request id, workspace context) and MUST NOT log raw node contents.
- **FR-015**: The system MUST expose the analytics capability as a read-only action in the authorization
  action set (e.g. `analytics:read`) so it can be granted/denied independently of node mutation actions.
- **FR-016**: Clients MUST be able to request a single metric or the full summary, so mobile/large-dataset
  callers can fetch only what they render.

### Key Entities *(graph model)*

- **Task node (input)**: existing `node` rows of the target collection/type (default `task`) within one
  workspace. Relevant attributes consumed by analytics: `status` property (compared against the configured
  "done" status), `created` and `updated` timestamps, and soft-delete (`deleted`) flag. Analytics read
  these nodes; they create no new nodes or edges.
- **Analytics summary (DTO, not persisted)**: the shared response contract aggregating Forecast,
  CycleTimeStats, Throughput series, CFD series, and Aging-WIP summary for a workspace + collection at a
  given `now`. Defined once in the shared analytics domain package.
- **Forecast metric**: Monte-Carlo completion result (`p50`, `p85`, `runs`, `samplesUsed`, distribution) or
  an "unavailable" marker with a reason code.
- **CycleTimeStats metric**: percentile summary (`p50`, `p85`, `p95`, `count`) over completed-item cycle
  times.
- **Throughput series**: per-period completed-item counts, oldest-first, for the configured period count.
- **CFD series (new)**: ordered time buckets, each a map of status → cumulative count, plus the ordered
  status bands.
- **Aging-WIP summary (new)**: list of in-progress items with their open age, plus per-age-band counts.
- **Graph relationships**: analytics is a pure read/projection over `node` rows scoped by `workspace_id`;
  it introduces no new edge types. (Status transitions are approximated from node timestamps today; an
  explicit status-history edge/event model is an out-of-scope future enhancement, see Assumptions.)

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A client can retrieve the full delivery analytics summary for a workspace with a single
  request, and the response contains the forecast, cycle-time, throughput, CFD, and aging-WIP sections.
- **SC-002**: For any fixed node set, `now`, period config, and forecast seed, the server route and the
  shared derivation helpers produce identical metric values (100% agreement), and repeated calls return
  identical results.
- **SC-003**: The analytics response for a workspace of 50,000 task nodes contains only the metric payload
  (no raw nodes), and the payload size is independent of node count (bounded by the configured period/bucket
  counts, not by the number of tasks).
- **SC-004**: The metric derivation math (backlog, throughput, cycle-time, CFD, aging) is defined in exactly
  one shared location; the count of independent implementations of any single metric across the repo is 1.
- **SC-005**: A mobile (or any second) client can render the same Insights numbers as web using only the
  shared contract + route, with zero re-implementation of the metric math.
- **SC-006**: 100% of malformed analytics requests (bad range, non-positive bucket, unknown collection)
  return a typed machine-readable error and 0% return HTTP 500.
- **SC-007**: 100% of analytics requests against a workspace the caller cannot read are rejected before any
  computation, and no cross-workspace data ever appears in an analytics response (verified by the workspace
  isolation invariant test).
- **SC-008**: When forecast history is insufficient, the response still returns the computable metrics with
  a machine-readable forecast-unavailable reason, and never errors.

## Assumptions

- **Completion timing approximation**: status-transition times are approximated from node `created`/`updated`
  timestamps and the current `status` value (as the existing `lib/insights.ts` does), because NovaFlow has no
  status-history event/edge model today. CFD and aging-WIP inherit this approximation. A precise
  status-transition history (derived from `audit_log`/`crdt_ops` or a status-change edge) is a future
  enhancement and out of scope for this epic; the chosen default keeps parity with the current web behavior.
- **Default "done" status** is the string `"done"` and the default analytics collection is `task`, both
  overridable in the request, matching `apps/web/src/lib/insights.ts` defaults.
- **Period model**: throughput periods default to 12 weekly windows; CFD bucket size and range and aging-WIP
  age bands are caller-specified with safe defaults (weekly buckets; age bands such as <1w / 1–2w / 2–4w /
  >4w) chosen because they match common delivery-analytics conventions.
- **Auth context**: this epic uses the existing principal-resolution boundary (today the dev
  `x-account-id`/`x-workspace-id`/`x-role` stand-in behind `requirePrincipal`); it adds an `analytics:read`
  action to the policy layer and does not depend on the real-auth epic landing first. The server remains the
  sole authority for whether analytics may be read.
- **Compute location**: analytics compute synchronously in the request path for the dataset sizes targeted
  here; an async/cached/materialized analytics pipeline (and a durable analytics cache) is a future
  enhancement and out of scope. Computation reads `node` rows via the existing graph/query layer.
- **Forecasting math reuse**: the existing `@novaflow/forecasting` pure functions (Monte-Carlo, cycle-time,
  throughput) are reused as-is for parity; CFD and aging-WIP are added as new pure functions in the same
  shared analytics domain so they are equally browser-safe and server-safe.
- **No new edges or persisted analytics nodes** are introduced; analytics is a read-only projection over the
  existing graph.
- **Mobile UI build** (rendering these metrics natively) may follow in a separate frontend epic; this epic
  guarantees the contract and route mobile will consume.
