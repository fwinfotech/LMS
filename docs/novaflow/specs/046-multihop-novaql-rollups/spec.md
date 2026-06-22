# Feature Specification: Multi-hop NovaQL & Graph Analytics Rollups

**Feature Branch**: `046-multihop-novaql-rollups`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Extend the NovaQL executor (single-hop today) with recursive traverse + traverse-then-aggregate; then ship the features it unlocks at once — Goal/OKR roll-up (Goal.progress as a derived downstream traversal over part_of/child_of, not a static number), a workload/capacity board (traverse assigned_to reverse → aggregate sum estimate), and Sprints/Iterations as nodes with auto burndown + Monte-Carlo P85 finish forecast."

## User Scenarios & Testing *(mandatory)*

<!--
  Lens-B enabling primitive (multi-hop NovaQL) plus the three consumers it unlocks. The primitive
  (US1) is the foundation; each consumer story is independently testable and independently valuable.
-->

### User Story 1 - Recursive traversal & traverse-then-aggregate in NovaQL (Priority: P1)

A power user, query author, or downstream feature needs to ask graph questions that span more than one
edge hop: "every Task transitively under this Epic via `part_of`", "every Task `assigned_to` (reverse)
this Person, then sum their `estimate`". Today the NovaQL executor resolves each `->edge->` exactly once
(`executor.ts` walks one hop per declared traversal, forward direction only). This story extends the
closed NovaQL grammar and executor with (a) **recursive traversal** — follow an edge type to a bounded
depth or until fixpoint, optionally in reverse direction — and (b) **traverse-then-aggregate** — run
`count`/`sum`/`group by` over the traversed result set, not just over the base type.

**Why this priority**: This is the enabling primitive. The constitution names NovaQL the safe query
surface, and the gap analysis calls multi-hop "the highest-leverage backend investment" — OKR roll-up,
workload board, sprint counts, and time roll-up all reduce to it. Without it none of the consumer
stories can exist; with it, all three become thin query expressions. It is the MVP slice.

**Independent Test**: Issue a NovaQL string with a recursive reverse traversal followed by an aggregate
through `POST /v1/query` against a seeded multi-level graph, and assert the returned node set / aggregate
rows match the hand-computed transitive answer. No UI required.

**Acceptance Scenarios**:

1. **Given** an Epic with three Tasks linked `part_of` and one of those Tasks having a sub-Task linked
   `part_of`, **When** I run a recursive `part_of` (reverse, transitive) traversal from the Epic,
   **Then** all four descendant Tasks are returned exactly once, regardless of depth.
2. **Given** a Person with five Tasks linked `assigned_to` (Task → Person) and `estimate` set on each,
   **When** I run a reverse `assigned_to` traversal then `aggregate sum estimate`, **Then** the result
   is a single aggregate row equal to the sum of those five estimates.
3. **Given** a graph that contains a cycle in the recursed edge type, **When** I run a transitive
   traversal, **Then** execution terminates, visits each node at most once, and never loops forever.
4. **Given** a recursive traversal with an explicit `depth(2)` bound, **When** I run it, **Then** only
   nodes within two hops are returned and deeper descendants are excluded.
5. **Given** a malformed multi-hop query (e.g. negative depth, unknown edge type, aggregate over a
   non-numeric field), **When** I submit it, **Then** the API returns a machine-readable error code with
   line/col where applicable and never a 500.
6. **Given** two nodes in different workspaces connected by an edge in one of them, **When** workspace A
   runs a transitive traversal, **Then** no workspace B node is ever reached or aggregated.

---

### User Story 2 - Goal / OKR roll-up as a derived value (Priority: P2)

A team lead manages Goals (OKRs) composed of child Goals and Tasks via `part_of` / `child_of` edges.
Today `Goal.progress` is a static number stored on the node (`node-types.ts`: `progress: { type:
'number', default: 0 }`) that someone must hand-edit and that silently drifts from reality. This story
makes Goal progress a **derived downstream roll-up**: a Goal's progress is computed from the completion
of its transitive children using the multi-hop primitive from US1, so it is always truthful and updates
when any descendant changes.

**Why this priority**: Highest-value direct consumer; it converts a lie-prone manual field into a
graph-native truth and is the canonical demonstration of the primitive. Depends on US1.

**Independent Test**: Build a Goal tree (Goal → child Goals → Tasks) with a known mix of done/not-done
leaves, request the Goal's derived progress, and assert it equals the computed roll-up fraction.

**Acceptance Scenarios**:

1. **Given** a Goal with four leaf Tasks under it (transitively) of which two are `done`, **When** I
   request the Goal's derived progress, **Then** it reports 50%.
2. **Given** a nested Goal tree (Goal A → Goal B → Tasks), **When** a Task under B is marked `done`,
   **Then** both B's and A's derived progress increase on the next read without any manual edit.
3. **Given** a Goal with no children, **When** I request its progress, **Then** the system returns a
   well-defined value (its own status, defaulting to 0%) rather than an error or division by zero.
4. **Given** a Goal whose child subtree contains a `part_of` cycle, **When** progress is computed,
   **Then** computation terminates and each leaf is counted once.
5. **Given** a derived progress read, **When** the result is returned, **Then** the response identifies
   which descendant nodes contributed (so the number is explainable, not a black box).

---

### User Story 3 - Workload / capacity board (Priority: P2)

A resource manager needs to see, per person (or team), how much estimated work is assigned to them so
they can rebalance. This is expressed directly as the motivating multi-hop query: for each Person,
traverse `assigned_to` **in reverse** (Task → Person) to gather their Tasks, then `aggregate sum
estimate group by` the person. The result is a capacity board: each person with their total committed
estimate and item count, sortable to surface over-allocation.

**Why this priority**: Second flagship consumer and the gap analysis's named motivating use case for
multi-hop. Independently valuable for staffing decisions. Depends on US1.

**Independent Test**: Seed several People and Tasks with `assigned_to` edges and varying `estimate`,
request the workload rollup, and assert each person's summed estimate and item count match.

**Acceptance Scenarios**:

1. **Given** three People with Tasks assigned via `assigned_to` and estimates set, **When** I request
   the workload board, **Then** each Person row shows the correct summed estimate and task count.
2. **Given** a Person with no assigned Tasks, **When** I request the board, **Then** that Person appears
   with a total of 0 (or is consistently omitted per a documented rule), never as an error.
3. **Given** a Task with no `estimate` set, **When** it is included in a person's roll-up, **Then** it
   contributes 0 to the sum and is still counted as one item (or excluded per a documented rule).
4. **Given** a board scoped to a single Team, **When** I request it, **Then** only People in that Team
   (reachable via `part_of`/membership edges) are aggregated.
5. **Given** the board is sorted by total estimate descending, **When** rendered, **Then** the most
   over-allocated person appears first.

---

### User Story 4 - Sprints / Iterations as nodes with burndown + Monte-Carlo finish forecast (Priority: P3)

A delivery lead runs time-boxed Sprints. This story introduces a **Sprint** node type whose membership
is expressed by edges (Tasks `part_of` a Sprint), and computes, from the graph + the temporal op-log:
(a) an **auto burndown** — remaining work over the sprint window — and (b) a **Monte-Carlo completion
forecast** — "P85 you finish 14 of 18". The completion math reuses the already-built and tested
forecasting engine (`packages/forecasting`, `monteCarloCompletion`, deterministic-seeded), narrating
its output rather than inventing schedule math.

**Why this priority**: Highest-effort consumer and depends on both US1 (membership traversal +
remaining-work aggregate) and the existing forecasting package. Independently valuable but later.

**Independent Test**: Create a Sprint with N member Tasks (a known mix of done/remaining and estimates),
request the sprint dashboard, and assert the burndown points and the Monte-Carlo P50/P85 "finish X of N"
figures match the engine output for a fixed seed.

**Acceptance Scenarios**:

1. **Given** a Sprint with 18 member Tasks of which 4 are `done`, **When** I request the sprint summary,
   **Then** it reports 14 remaining and 4 complete with the correct remaining-estimate sum.
2. **Given** historical throughput and 14 remaining items, **When** I request the forecast, **Then** it
   returns a P50 and a P85 "finish K of 18" figure, with P85 ≥ P50 (more conservative).
3. **Given** the same sprint and the same fixed seed, **When** the forecast is computed twice, **Then**
   the P50/P85 results are identical (deterministic).
4. **Given** a sprint window with daily snapshots, **When** I request the burndown, **Then** it returns
   an ordered series of remaining-work points spanning start to end (or today).
5. **Given** a Task is added to or removed from the Sprint, **When** I re-request the summary, **Then**
   counts and remaining work reflect the new membership without manual recalculation.

---

### Edge Cases

- **Cycles in the recursed edge type** (`part_of`/`child_of`/`depends_on` loops): traversal must detect
  re-visits and terminate; each node counted at most once.
- **Unbounded depth / very deep graphs**: a default maximum traversal depth (and/or visited-node cap)
  guards against runaway queries; exceeding it returns a machine-readable limit error, not a hang.
- **Diamond fan-in** (a node reachable by multiple paths): the node is included exactly once in the
  result set and counted once in aggregates.
- **Reverse vs forward direction confusion**: the grammar must let a query state direction explicitly;
  default direction is documented and stable.
- **Aggregate over a missing/non-numeric field** (`sum estimate` where `estimate` absent): missing
  contributes 0 per the documented rule; non-numeric values yield a validation error, never a 500.
- **Empty traversal result** (no edges of that type): aggregate returns the identity value (count 0,
  sum 0), not an error.
- **Goal with a self-`part_of` edge or pointing at itself**: excluded from its own roll-up; no infinite
  loop, no divide-by-zero.
- **Cross-workspace edge leakage**: a traversal must never cross `workspace_id`; isolation holds across
  every hop, not just the first.
- **Soft-deleted nodes** (`deleted` set): excluded from traversal results and aggregates by default.
- **Concurrent edits during a multi-step roll-up**: a single roll-up read reflects a consistent
  snapshot; it does not mix half of one version with half of another.
- **Monte-Carlo with zero throughput history**: forecast returns a clearly-flagged "insufficient data"
  result rather than a misleading certain finish or a crash.

## Requirements *(mandatory)*

### Functional Requirements

#### Multi-hop NovaQL primitive (US1)

- **FR-001**: The NovaQL grammar MUST support a **recursive traversal** operator that follows a single
  edge type transitively (one hop to fixpoint) in addition to the existing single-hop form.
- **FR-002**: A traversal MUST be expressible in **reverse direction** (follow edges from target to
  source), so that `assigned_to` (Task → Person) can be walked Person → Tasks.
- **FR-003**: A recursive traversal MUST accept an optional **depth bound**; when omitted a system
  default maximum depth applies, and the default MUST be documented.
- **FR-004**: Recursive traversal MUST **terminate on cycles**, visiting each reachable node at most
  once and including each node in the result exactly once (de-duplicated across paths).
- **FR-005**: The executor MUST support **traverse-then-aggregate**: applying `count`, `sum <field>`,
  and `group by <field>` to the set produced by a (possibly recursive/reverse) traversal, not only to
  the base type.
- **FR-006**: Every traversal hop MUST be **workspace-scoped**: no node, edge, or aggregate from another
  `workspace_id` is ever reached or counted (Constitution Art. II).
- **FR-007**: Multi-hop traversal and aggregation MUST **exclude soft-deleted nodes** (`deleted` set) by
  default.
- **FR-008**: Malformed multi-hop queries (negative/zero depth, unknown edge type, aggregate over a
  non-numeric field, unparseable syntax) MUST return a **machine-readable error code** (with line/col
  for parse errors) inside the `{ data, meta }` envelope and MUST NOT return a 500 (Constitution Art.
  IX).
- **FR-009**: The system MUST enforce a **traversal cost guard** (max depth and/or max visited nodes);
  exceeding it returns a defined limit error rather than running unbounded.
- **FR-010**: Multi-hop queries MUST be served over the existing `POST /v1/query` surface, preserving
  the `{ data, meta }` envelope and the result shapes (`nodes` vs `aggregate`).
- **FR-011**: A given multi-hop query over an unchanged graph MUST return **deterministic** results
  (stable ordering and identical aggregates) across repeated executions.

#### Goal / OKR roll-up (US2)

- **FR-012**: The system MUST compute a Goal's **progress as a derived downstream roll-up** over its
  transitive children via `part_of` / `child_of`, rather than reading a static stored number.
- **FR-013**: Derived Goal progress MUST be defined as the fraction of transitive **leaf** work items
  that are complete (`done`), with the completion rule documented.
- **FR-014**: Goal progress MUST roll up through **nested Goals** so that completing a leaf updates every
  ancestor Goal's progress on the next read.
- **FR-015**: A Goal with **no children** MUST return a well-defined progress value (default 0% / its own
  status) without error or division by zero.
- **FR-016**: A derived-progress response MUST be **explainable**: it identifies the contributing
  descendant nodes (counts of complete vs total) so the percentage can be audited.
- **FR-017**: Goal roll-up MUST be **cycle-safe**: a `part_of`/`child_of` loop in the subtree does not
  cause infinite computation and does not double-count any leaf.

#### Workload / capacity board (US3)

- **FR-018**: Users MUST be able to retrieve a **workload roll-up**: for each Person (or Team), the sum
  of `estimate` over Tasks reached by reversing `assigned_to`, grouped by the person/team.
- **FR-019**: The workload roll-up MUST report, per group, both the **summed estimate** and the **item
  count** of contributing Tasks.
- **FR-020**: Tasks with **no `estimate`** MUST follow the documented rule (contribute 0 to the sum,
  still counted) and never break the aggregate.
- **FR-021**: A People-with-no-assigned-work case MUST be handled per a documented rule (appear with 0,
  or be omitted) consistently.
- **FR-022**: The workload roll-up MUST be **scopable** (e.g. to one Team via membership edges) and
  **sortable** by total estimate.

#### Sprints / Iterations (US4)

- **FR-023**: The system MUST support a **Sprint** (Iteration) node type carrying at least a name, start
  date, and end date, with member Tasks expressed by edges (Task `part_of` Sprint).
- **FR-024**: For a Sprint the system MUST compute a **summary**: total members, complete count,
  remaining count, and remaining-estimate sum, derived from membership traversal + aggregation (US1).
- **FR-025**: The system MUST compute an **auto burndown**: an ordered series of remaining-work points
  across the sprint window derived from the temporal record, not hand-maintained.
- **FR-026**: The system MUST compute a **Monte-Carlo completion forecast** for the Sprint reusing the
  existing forecasting engine, returning P50 and P85 "finish K of N" figures with **P85 ≥ P50**.
- **FR-027**: The Monte-Carlo forecast MUST be **deterministic** for a fixed seed and identical inputs
  (Constitution-aligned reproducibility).
- **FR-028**: Sprint summary, burndown, and forecast MUST reflect **current membership**: adding or
  removing a Task from the Sprint changes the outputs on the next read with no manual recalculation.
- **FR-029**: A forecast with **insufficient throughput history** MUST return a clearly-flagged
  low-confidence / insufficient-data result, never a misleadingly certain finish or a crash.

#### Cross-cutting

- **FR-030**: All new read surfaces MUST require an authorized principal and respect node/edge RBAC; a
  roll-up MUST NOT include or reveal nodes the principal could not read directly (Constitution Art. III).
- **FR-031**: Derived/roll-up values MUST be **read-time computations** that never destructively
  overwrite stored history; the append-only `crdt_ops`/`audit_log` invariant is preserved (Art. V).

### Key Entities *(graph model)*

- **Goal** (node type, existing): an OKR/objective. Its `progress` becomes a **derived** downstream
  roll-up rather than an authoritative stored scalar. Relates to children via `part_of` / `child_of`
  edges.
- **Task** (node type, existing): the leaf work item carrying `status` (completion) and `estimate`.
  Participates in roll-ups as a leaf via `part_of` (to Goal/Epic/Sprint) and `assigned_to` (to Person).
- **Person** / **Team** (node types, existing): aggregation groups for the workload board, reached by
  reversing `assigned_to` and via membership/`part_of` edges.
- **Sprint** (node type, **new**): a time-boxed iteration with start/end; member Tasks join via
  `part_of` edges. Source for burndown + Monte-Carlo summaries.
- **Edge types** (existing system edges): `part_of`, `child_of` (Goal/Sprint composition), `assigned_to`
  (Task → Person, walked in reverse for workload), `depends_on` (cycle-relevant). No new edge type is
  required; reverse and recursive walking of existing types is the new capability.
- **Multi-hop NovaQL query** (AST extension, not a stored entity): adds recursion (transitive), a
  direction (forward/reverse), and an optional depth bound to the existing `Traversal`, and permits an
  `Aggregate` to apply after traversal.
- **Roll-up / aggregate result** (read DTO, not stored): grouped rows (group key, sum, count) or a
  derived-progress object (fraction + contributing node ids), returned in the `{ data, meta }` envelope.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A reverse-recursive traversal of an N-level graph returns 100% of transitive descendants
  and exactly 0 false members (each node once), verified against a hand-computed expected set.
- **SC-002**: Traverse-then-aggregate (`sum`/`count`/`group by`) returns numbers identical to a
  hand-computed roll-up over the same seed, with 0 discrepancy.
- **SC-003**: 100% of multi-hop queries containing a cycle terminate; 0% hang, across the test corpus.
- **SC-004**: 100% of malformed multi-hop queries return a typed error code (never a 500); parse errors
  include line/col.
- **SC-005**: 0 cross-workspace nodes appear in any multi-hop result across the isolation test suite.
- **SC-006**: Goal progress equals the true leaf-completion fraction in 100% of seeded trees; marking
  one leaf `done` changes the reported ancestor progress with no manual edit.
- **SC-007**: The workload board's per-person summed estimate and item count match the seeded totals
  exactly for every group.
- **SC-008**: For every Sprint forecast, P85 ≥ P50 holds, and re-running with the same seed yields byte-
  identical P50/P85 figures (deterministic) in 100% of runs.
- **SC-009**: A sprint summary recomputes correct remaining counts within one read after a membership
  change, with no manual recalculation step.
- **SC-010**: A bounded-depth or visited-node cap is enforced: queries exceeding it return a limit error
  in 100% of cases rather than exceeding the cap.

## Assumptions

- **Builds on 040** (graph/edge API): edge reading by type and direction is available to the executor;
  this epic adds recursion + post-traversal aggregation on top of that foundation.
- **Reverse traversal is computed by walking incoming edges** of the named type (no new reverse edge
  rows are stored); `assigned_to` stays Task → Person and is read in reverse for workload.
- **Default maximum traversal depth** is a documented finite constant (assumed 32 hops) and the
  default direction for an existing single-hop traversal stays **forward** to preserve current behavior.
- **Leaf completion rule**: a leaf is a non-Goal/non-Sprint work item; "complete" means `status` is
  `done` (from `TASK_STATUSES`). Goals/Sprints are interior nodes, not counted as leaves themselves.
- **Missing `estimate` contributes 0** to sums (matching the planner's existing `COALESCE(SUM(...),0)`
  behavior) and the item is still counted.
- **Monte-Carlo math is reused, not reinvented**: the existing `packages/forecasting`
  `monteCarloCompletion` (deterministic-seeded) supplies P50/P85; this epic narrates/wires it and does
  not change its algorithm.
- **Roll-ups are computed on read** (no precomputed/materialized cache in v1); a caching layer is a
  later optimization and out of scope here.
- **Auth remains the existing principal-resolution path**; this epic adds no new auth mechanism but its
  read routes go through the same authorization as existing query routes.
- **Sprint node type** is additive to the system node-type registry; existing node/edge schema (jsonb
  properties + edges) needs no structural migration beyond registering the type.
- **Web/mobile surfaces** (capacity board UI, goal progress bars, sprint burndown chart) consume these
  read APIs; their visual design is in scope for the plan but the data contracts are defined here.
