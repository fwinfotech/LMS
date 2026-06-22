# Feature Specification: Views — Filters, Saved Views & Un-hardcoded Collections

**Feature Branch**: `045-views-filters-saved`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Epic 045 (Bucket 1 — built-but-not-exposed). Wire the working NovaQL filter→planner→`POST /v1/query` path into a filter bar across every view; wire the built-but-unused `SelectionModel` into click-to-select; persist Saved Views as `View` nodes (NovaQL + the unused `render` clause), shareable and leak-proof via `ShareScope`; un-hardcode the collection so views can query Epic/Doc/Goal/Person/Team instead of always `'tasks'`. Depends on 040 (graph/edge API) and 044 (search/discovery).

## User Scenarios & Testing *(mandatory)*

<!--
  Each user story is an independently shippable slice. P1 alone is a viable MVP:
  it makes the five views render any collection and be filterable end-to-end.
-->

### User Story 1 - Filter any collection across every view (Priority: P1)

A member opens the Kanban, Table, Timeline, or Calendar view and uses a filter bar to narrow what is shown — by status, assignee, due date, priority, or free-text title match. The view re-renders only the matching nodes, and the same filter applies regardless of which of the four layouts the member is looking at. Crucially, the member can also switch the underlying **collection** the view reads (Task, Epic, Doc, Goal, Person, Team), because today every view is hardwired to `'tasks'`.

**Why this priority**: This is the MVP. The NovaQL filter→planner→`POST /v1/query` path already works end-to-end on the server; the only gap is a UI that emits filters and a view layer that can read a collection other than `'tasks'`. Shipping this alone turns five fixed, single-collection screens into a real, filterable graph browser — the cheapest credible-product unlock in Bucket 1.

**Independent Test**: Open the Table view, switch its collection to Epic, add a filter `status = "open"`, and confirm only open epics appear; switch to Kanban with the same filter and confirm the same result set. No saved-view or selection machinery is required for this to deliver value.

**Acceptance Scenarios**:

1. **Given** a workspace with open and done tasks, **When** the member adds the filter `status = "open"` in the filter bar, **Then** the view shows only open tasks and excludes done tasks.
2. **Given** the same filter, **When** the member switches from Table to Kanban to Timeline to Calendar, **Then** every layout renders the identical filtered result set (the filter is layout-independent).
3. **Given** the collection selector, **When** the member changes the collection from Task to Epic, **Then** the view queries `epics(...)` and renders epic nodes, never tasks.
4. **Given** a free-text box, **When** the member types `roadmap`, **Then** the view emits a `title contains "roadmap"` predicate and shows only nodes whose title contains that substring.
5. **Given** a filter referencing the current user, **When** the member selects "assigned to me", **Then** the query uses the `me()` function and the server (not the client) resolves the principal — results are scoped to the authenticated member's id.
6. **Given** a syntactically or semantically invalid filter combination, **When** the query is submitted, **Then** the view renders an inline error banner with the machine-readable error code (and parser line/col when applicable) and never blank-screens, and the previous results stay visible until a valid query succeeds.
7. **Given** a filter that matches nothing, **When** the query returns zero nodes, **Then** the view shows an explicit empty state, not a spinner or a blank screen.

---

### User Story 2 - Save, name, and reopen a view (Priority: P2)

A member configures a useful filter + collection + layout (e.g. "My open epics, as a Kanban grouped by status") and saves it with a name. The saved view appears in a list; reopening it restores the exact collection, filter, sort, and layout. Saved views are persisted as `View` nodes in the graph, storing the NovaQL query and the `render` clause (renderer + options), so they survive reload, are workspace-scoped, and are themselves graph entities.

**Why this priority**: Saving builds directly on P1 (it persists what P1 produces) and is rated S/inSpecs in the gap analysis. It converts a one-off filter into a durable, reusable artifact and lays the storage substrate (`View` nodes carrying the `render` clause that exists in the AST but has no consumer) that dashboards (Epic 049) later compose.

**Independent Test**: Build a filtered Kanban, save it as "My open epics", reload the app, open the saved view from the list, and confirm the collection, filter, sort, and Kanban layout are all restored exactly.

**Acceptance Scenarios**:

1. **Given** a configured filter + collection + layout, **When** the member saves it as "My open epics", **Then** a `View` node is created in the current workspace storing the NovaQL query text and the `render` clause, and the view appears in the member's saved-views list.
2. **Given** a saved view, **When** the member reopens it after a full reload, **Then** the collection, every filter predicate, the sort, and the renderer + render options are restored identically.
3. **Given** a saved view the member owns, **When** the member edits its filter and re-saves, **Then** the same `View` node is updated (not duplicated) and the new query is what reopens.
4. **Given** a saved view the member owns, **When** the member deletes it, **Then** it disappears from the list and reopening it is no longer possible.
5. **Given** two saved views with the same name, **When** both are created, **Then** each is a distinct `View` node with a stable id and both remain independently openable (name is a label, not a key).
6. **Given** a saved view stored against the Epic collection, **When** it is opened, **Then** it reads `epics(...)` — proving the un-hardcoded collection persists through the saved view.

---

### User Story 3 - Cross-block selection that follows the node (Priority: P2)

A member clicks a card in the Kanban; the corresponding row in the Table and the corresponding bar in the Timeline highlight as selected too, because all blocks share one `SelectionModel`. The member can multi-select (toggle several nodes), clear the selection, and the selection is automatically pruned when a selected node is deleted or filtered out so it never points at a node that is no longer present.

**Why this priority**: The `SelectionModel` is already built and tested (`view-blocks/src/selection.ts`) with no consumer. Wiring it is pure surface work that makes the "one connected graph viewed many ways" thesis tangible, and it is the substrate bulk actions and dashboards later build on. It is independent of saving (P2 sibling) and of filtering beyond sharing the same view shell.

**Independent Test**: With Kanban and Table visible, click a card in the Kanban and confirm the matching Table row shows as selected; click it again and confirm both deselect; delete the selected node and confirm the selection becomes empty.

**Acceptance Scenarios**:

1. **Given** a node visible in multiple blocks, **When** the member clicks it in one block, **Then** the same node renders as selected in every block that displays it.
2. **Given** a selected node, **When** the member clicks it again, **Then** it is deselected everywhere (toggle semantics).
3. **Given** several selected nodes, **When** the member triggers "clear selection", **Then** no node is selected in any block.
4. **Given** a selected node, **When** that node is deleted or no longer matches the active filter, **Then** the selection is pruned so it contains only ids still present in the result set.
5. **Given** the immutable selection model, **When** any selection operation runs, **Then** it produces a new selection value (no in-place mutation), so it drops cleanly into client state.

---

### User Story 4 - Share a view, leak-proof (Priority: P3)

A member shares a saved view with another member or via a read-only link. The recipient sees the view's results, but **only** the nodes the sharer themselves can read — a shared view can never expose a node outside the sharer's visibility, and never a node from another workspace. Sharing is mediated by the already-proven `ShareScope.forShare` invariant.

**Why this priority**: Sharing depends on saved views existing (P2) and on the authority work in 040/041, so it sequences last. It is high-value (collaboration) but the leak-proof builder already exists, so the work is wiring share resolution onto the `View` node and enforcing the scope on read.

**Independent Test**: As member A, save a view whose query would match a node A cannot read; share it with member B; confirm B sees only the subset A can read and never the restricted node, and that a recipient in workspace W2 can never resolve a view shared in W1.

**Acceptance Scenarios**:

1. **Given** member A shares a saved view with member B, **When** B opens it, **Then** B sees the view's results filtered to the intersection of (matches the query) and (A can read), computed via `ShareScope.forShare`.
2. **Given** a node A cannot read but the query matches, **When** B (or A) opens the shared view, **Then** that node is absent from the shared results — the share cannot leak what the sharer cannot see.
3. **Given** a view shared in workspace W1, **When** a principal whose context is W2 attempts to resolve it, **Then** resolution is denied — cross-workspace reach is impossible.
4. **Given** a read-only share, **When** the recipient attempts a mutation through the shared view, **Then** the action is rejected (the share grants read visibility only).
5. **Given** a share is revoked, **When** the recipient reopens the link, **Then** access is denied.

---

### Edge Cases

- **Unknown / non-queryable collection**: a view configured against a collection NovaQL does not recognise returns a machine-readable error code, never a 500, and the view shows an inline banner.
- **Filter on a field that does not exist on the chosen collection** (e.g. `assignee` on a Doc): the server rejects with a precise error code; the UI surfaces it inline and keeps prior results.
- **`me()` with no authenticated principal**: rejected by the server as unauthorized; the client triggers exactly one refresh+retry, never a loop.
- **Saved view whose stored query no longer parses** (grammar drift): opening it shows the parse error with line/col rather than silently returning everything.
- **Selecting a node, then changing the collection**: the selection is pruned to the new result set (likely empty), never carrying stale ids across collections.
- **Very large result set**: the view respects the query `limit`; a missing limit applies a sane default page size so a view cannot pull an unbounded set.
- **Concurrent edit of the same saved view from two sessions**: last write wins on the `View` node's scalar fields via the standard scalar-merge rules; no duplicate `View` node is created.
- **Sharer's permissions change after sharing**: the shared scope is recomputed against the sharer's *current* visibility on each open, so a later-revoked node stops appearing.
- **Empty filter bar**: an empty filter is valid and means "all nodes of this collection" (subject to the default limit and the viewer's own read scope).

## Requirements *(mandatory)*

### Functional Requirements

#### Filtering & un-hardcoded collections (US1)

- **FR-001**: The system MUST render a filter bar on the Kanban, Table, Timeline, and Calendar views that lets a member add, edit, and remove filter predicates.
- **FR-002**: The filter bar MUST translate UI controls into a NovaQL query and submit it via the existing `POST /v1/query` endpoint (parser→planner→executor path), without introducing a parallel query mechanism.
- **FR-003**: Each view MUST be parameterized by collection (node type) and MUST be able to query Task, Epic, Doc, Goal, Person, and Team — replacing the hardcoded `'tasks'` collection used by every view today.
- **FR-004**: A member MUST be able to choose the collection a view reads, and switching the collection MUST re-issue the query against that collection.
- **FR-005**: The system MUST support filter predicates for at least equality/inequality (`eq`/`ne`), comparisons (`gt`/`gte`/`lt`/`lte`), membership (`in`), and substring match (`contains`) on title — matching the NovaQL `Operator` set.
- **FR-006**: The system MUST expose the `me()` and `now()` query functions through the filter bar (e.g. "assigned to me", "due before now"), and the server MUST resolve `me()` from the authenticated principal, never from a client-supplied value.
- **FR-007**: The same filter state MUST produce identical result sets across all four layouts (filtering is layout-independent).
- **FR-008**: On an invalid query, the system MUST surface the machine-readable error code (and parser line/col where available) in an inline banner, MUST NOT blank-screen, and MUST retain the last successful results.
- **FR-009**: On a zero-result query, the system MUST render an explicit empty state distinct from the loading and error states.
- **FR-010**: Every query the views issue MUST carry the workspace context so results are confined to the current workspace; switching workspace MUST purge cached view results.
- **FR-011**: The system MUST apply a sort when the view specifies one and MUST bound result size with the query `limit`, applying a sane default page size when no limit is given.

#### Saved Views (US2)

- **FR-012**: A member MUST be able to save the current collection + filter + sort + layout as a named Saved View.
- **FR-013**: A Saved View MUST be persisted as a `View` node in the current workspace, storing the NovaQL query (collection + filters + sort + limit) and the `render` clause (renderer + options) from the AST.
- **FR-014**: The system MUST list a member's Saved Views and MUST let the member reopen one, restoring the collection, every filter predicate, the sort, and the renderer + render options exactly.
- **FR-015**: A member MUST be able to rename, edit (re-save), and delete a Saved View they own; editing MUST update the existing `View` node rather than create a duplicate.
- **FR-016**: View names MUST be labels, not unique keys — two views may share a name and remain distinct nodes with stable ids.
- **FR-017**: The stored renderer MUST drive which layout opens (e.g. `kanban`, `table`, `timeline`, `calendar`), and the stored render options (e.g. `columns: status`) MUST be reapplied on open.
- **FR-018**: Writes that create a `View` node MUST be idempotent under retry (a retried save produces exactly one `View` node), per the project's idempotency discipline.

#### Cross-block selection (US3)

- **FR-019**: The system MUST wire the existing immutable `SelectionModel` into board and table (and timeline where applicable) so that selecting a node in one block reflects in all blocks that display it.
- **FR-020**: Selection MUST support toggle (select/deselect), multi-select, and clear, using the immutable model's operations (each op returns a new model; no in-place mutation).
- **FR-021**: The system MUST prune the selection to the current result set whenever nodes are deleted or filtered out, so the selection never references a node not present.
- **FR-022**: Selection state MUST be ephemeral per session (not persisted on the `View` node) unless a later epic specifies otherwise.

#### Sharing & leak-proofing (US4)

- **FR-023**: A member MUST be able to share a Saved View with another workspace member and/or via a read-only link.
- **FR-024**: When a shared view is opened, the visible nodes MUST be computed via `ShareScope.forShare` so the result is the intersection of (query matches) and (the sharer can read) — a shared view MUST NOT expose any node the sharer cannot read.
- **FR-025**: Shared-view resolution MUST be workspace-isolated: a view shared in workspace A MUST be unreachable from workspace B's context across read, query, and traverse.
- **FR-026**: A read-only shared view MUST reject mutation attempts made through it.
- **FR-027**: The share scope MUST be recomputed against the sharer's current read visibility on each open, and a revoked share MUST deny subsequent access.
- **FR-028**: The server MUST be the sole authority for filter resolution, principal resolution, share-scope computation, and read enforcement; client role/claims affect UI affordances only.

#### Cross-cutting

- **FR-029**: All view, filter, save, and share interactions MUST surface errors via the `{ data, meta }` envelope's machine-readable error codes and MUST NOT return a 500 for bad input.
- **FR-030**: Shared client logic (query building, selection, saved-view (de)serialization) MUST live in framework-agnostic packages (`view-blocks`, `api-client`, `novaql`) reused by web and mobile, not duplicated per platform.

### Key Entities *(graph model)*

- **View node** (`type: "view"`): a node representing a Saved View. Properties: `name` (label), `collection` (the node type the view queries, e.g. `task`/`epic`/`doc`/`goal`/`person`/`team`), `query` (the NovaQL query text or serialized AST — filters + sort + limit), `render` (the `RenderClause`: `renderer` + `options`), and standard `created_by` / `workspace_id` ownership. Lives in the same `nodes` table as every other entity.
- **Filter / Predicate** (value object, not a node): `{ field, op, value }` mirroring the NovaQL `Predicate`; `op` ∈ {eq, ne, gt, gte, lt, lte, in, contains}; `value` is a literal or list, including the `me()` / `now()` call literals resolved server-side.
- **RenderClause** (value object on the View node): `{ renderer, options }` — the previously-unused AST clause that selects layout and per-layout options (e.g. `kanban` with `columns: status`).
- **SelectionModel** (ephemeral client value object): an immutable set of selected node ids shared across blocks; not persisted.
- **Collection** (the query subject): a node type the view targets — un-hardcoded from `'tasks'` to any of Task, Epic, Doc, Goal, Person, Team.
- **Share / ShareScope** (relationship + value object): a share associates a `View` node with recipients (member or token); the effective visible set is the `ShareScope` built by `ShareScope.forShare` from the sharer's read-permitted nodes. Edge type: a `shared_with` edge from the `View` node to a recipient principal (or a token-backed share record), workspace-scoped.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of the four layouts (Kanban, Table, Timeline, Calendar) can render every one of the six collections (Task, Epic, Doc, Goal, Person, Team) — 24/24 layout×collection combinations produce results with no code referencing a hardcoded `'tasks'` collection in the view layer.
- **SC-002**: A filter applied in one layout yields a byte-identical result-id set when the member switches to each of the other three layouts (verified across all four), in 100% of trials.
- **SC-003**: A member can go from an unfiltered view to a saved, named, filtered view and reopen it after a full reload with the collection, filters, sort, and layout fully restored, in under 30 seconds and with zero fidelity loss.
- **SC-004**: A free-text search of a single term returns matching nodes via a `title contains` predicate with no client-side filtering fallback (the server does the matching) for 100% of queries.
- **SC-005**: For every shared view, the recipient's visible node set is a subset of the sharer's readable node set — 0 leak incidents across the invariant suite, including cross-workspace and post-revocation cases.
- **SC-006**: Clicking a node in one block reflects its selection in every other block displaying it within one render cycle, and 0 selections ever reference a node absent from the current result set (selection-prune invariant holds in 100% of delete/filter cases).
- **SC-007**: Invalid queries produce an inline error with a machine-readable code in 100% of cases and 0 blank screens and 0 HTTP 500s for bad input.
- **SC-008**: A retried Saved-View save produces exactly one `View` node in 100% of retry trials (idempotency holds).

## Assumptions

- **NovaQL collection grammar**: the parser/planner already accept a collection token (currently exercised with `tasks`); this epic assumes the same grammar accepts the other collection plurals (`epics`, `docs`, `goals`, `persons`/`people`, `teams`) or that the planner is extended minimally to map them to node types. If a plural is not yet recognised, the chosen default is to add the mapping in the planner rather than change the lexer grammar.
- **Depends on 040 (graph/edge API)** for reading related entities and on **044 (search/discovery)** for the free-text/find-by-title substrate that the `contains` filter and the search box reuse.
- **Principal authority**: `me()` resolution and read enforcement rely on the server-side principal resolution that 041 hardens; until then the dev header stand-in resolves the principal, but the resolution point is server-side and swappable (filters never trust a client-supplied identity).
- **`created_by` ownership** on the `View` node is required for "edit/delete a view you own"; the chosen default is to use the `created_by` column being introduced in the auth/ownership work (041) and to gate view mutation on it.
- **Render renderers**: the recognised renderer values for v1 are `kanban`, `table`, `timeline`, and `calendar`; an unknown renderer falls back to `table` with a non-blocking notice.
- **Selection persistence**: cross-session/persisted selection and bulk actions on a selection are out of scope for this epic (ephemeral selection only); dashboards composing saved views are Epic 049.
- **Mobile**: the React Native shell consumes the same shared `view-blocks`/`api-client`/`novaql` packages; a full mobile filter UI may land incrementally but the shared logic is built platform-agnostic here.
- **Default page size**: when a view omits a `limit`, a default bound (e.g. 100) is applied so no view can request an unbounded result set.
