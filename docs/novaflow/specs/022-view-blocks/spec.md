# Feature Specification: View Blocks — Pure Kanban / Table / Timeline / Calendar View-Models + Inter-Block Selection

**Feature Branch**: `022-view-blocks`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "`@novaflow/view-blocks`: pure (framework-agnostic) Kanban / Table / Timeline / Calendar view-models + an inter-block selection model — the data→viewmodel transforms reused by web and mobile (Frontend constitution Art. 6 'Pure view models', Art. 7 'Shared core, thin shells'; roadmap row 022)."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native: the same set of nodes must be presentable as a board, a table, a timeline,
  and a calendar, on web and on mobile. Before this feature the client surface had no way to turn a flat
  list of graph nodes into a renderable view shape, and no way to share a selection across those views.
  This package is the pure core: dependency-free, DOM-free data→viewmodel transforms (+ an immutable
  selection model) that web (023) and mobile (029) renderers consume. The named safety property is
  PARTITION — a bucketing view never loses a node and never shows it twice.
-->

### User Story 1 - Turn graph nodes into board / table / timeline / calendar shapes (Priority: P1)

A client renderer (the web SPA's board view, a mobile list, a future dashboard tile) has a flat array of
graph nodes and needs to present them as a Kanban board grouped by a property, as a sortable table, as a
timeline of fractional bars, or as a month calendar. The renderer must not reimplement bucketing per
platform, must not depend on the DOM, and must trust that every node it was given appears exactly once in
the result — never silently dropped, never duplicated.

**Why this priority**: This is the foundational client-core slice (roadmap row 022). Every downstream
client view (web foundation 023, web surfaces 024, mobile 029) consumes these transforms; without them the
React/RN shells would each hand-roll bucketing and diverge. It is the smallest unit that delivers a
reusable, tested view layer with a provable trust property.

**Independent Test**: Feed a mixed fixture of nodes (some with a known group value, some with an unknown
value, some missing the field; some dated in-range, some out-of-range, some undated) into `buildKanban`,
`buildTable`, `buildTimeline`, and `buildCalendar`, and assert each transform returns a view-model in which
the union of every bucket equals the input set, once each — proving the views are reusable and lossless
with no renderer attached.

**Acceptance Scenarios**:

1. **Given** nodes carrying a `status` property and a declared column order `['open','in_progress','blocked','done']`, **When** `buildKanban(nodes, { groupBy: 'status', columns })` runs, **Then** the declared columns appear first in that exact order (even when empty), a node whose `status` is not in the declared set gets its own appended column, a node missing `status` lands in a trailing `Unassigned` column, and every input node lands in **exactly one** column.
2. **Given** nodes and a list of column definitions plus a `{ field, dir }` sort, **When** `buildTable(nodes, columns, sort)` runs, **Then** each node becomes one row whose `cells` are the column fields read to display strings, the rows are a stable total ordering (equal keys keep input order; `undefined` values sort last regardless of direction), and the row set is a permutation of the input — no node dropped or duplicated.
3. **Given** nodes with start/end date properties and a `{ start, end }` range, **When** `buildTimeline(nodes, { startField, endField, range })` runs, **Then** each dated node becomes a bar with `offset ∈ [0,1]` and `offset + length ≤ 1` (clamped to the visible range), a node with only an end date becomes a zero-length marker, a node with no parseable date goes to `unscheduled`, and `bars ∪ unscheduled` equals the input set, once each.
4. **Given** nodes with a date property and a `{ year, month }`, **When** `buildCalendar(nodes, { dateField, year, month })` runs, **Then** the result has one day cell per day of that month (UTC-stable, leap-year-correct), each dated node sits in its day cell, dated nodes outside the month go to `outside`, undated nodes go to `undated`, and `days ∪ outside ∪ undated` equals the input set, once each.

---

### User Story 2 - Share one selection across every view block (Priority: P2)

A user selects a card on the Kanban board; the same node should highlight as a row in the Table and a bar
in the Timeline. The client needs one selection value that every view block reads, that can be toggled and
mutated without surprising side effects, and that can be cleaned up when nodes are deleted — so a selection
never references a node that no longer exists (no "ghost" highlight).

**Why this priority**: It is the "inter-block selection" half of roadmap row 022 — high value for the
multi-view experience but secondary to the transforms themselves, which can render without it. It is a
small immutable value object with no rendering, so it ships alongside the transforms.

**Independent Test**: Construct a `SelectionModel`, toggle/add/remove ids, confirm each operation returns a
new model leaving the original unchanged, confirm a no-op operation returns the same instance, and confirm
`prune` against a surviving id set drops ids that no longer exist — all without any view or framework.

**Acceptance Scenarios**:

1. **Given** an empty `SelectionModel`, **When** `toggle('a')` then `toggle('a')` are applied, **Then** the first result contains `a` and the second is back to empty — toggle is involutive — and the original model is unchanged (immutability).
2. **Given** a `SelectionModel` already containing `a`, **When** `with('a')` or `without('b')` is called (a no-op for that model), **Then** the **same instance** is returned (referential no-op), and the original is never mutated.
3. **Given** a `SelectionModel` containing `['a','b','c']`, **When** `prune(['a','c'])` is called because `b` was deleted, **Then** the result selects only `['a','c']` — the selection never references a node that no longer exists.

---

### Edge Cases

- **Empty input**: every transform handles zero nodes — `buildKanban` still renders the declared columns (empty); `buildCalendar` still lays out all day cells; `buildTable`/`buildTimeline` return empty rows/bars. No crash, no special-casing by the caller.
- **Missing / null group or date value**: a node missing the `groupBy` field routes to `Unassigned`; a node with a missing/null/unparseable date routes to `unscheduled` (timeline) or `undated` (calendar) — never dropped, never thrown.
- **Unknown group value**: a `status` value not in the declared Kanban column set gets its own appended column rather than being lost.
- **Unparseable date string / non-string non-number date**: `readDate` returns `undefined` (the node is treated as undated) instead of producing `NaN` positions.
- **Timeline range of zero or negative span**: when `range.end ≤ range.start` (span ≤ 0), bars get `offset = 0`, `length = 0` rather than dividing by zero.
- **Bar extending beyond the visible range**: a node whose start/end falls outside the range is clamped so `offset ∈ [0,1]` and `offset + length ≤ 1` (the BOUNDS property).
- **Reversed start/end on a node**: `buildTimeline` normalises to `lo = min(start,end)`, `hi = max(start,end)` so a bar never has negative length.
- **Timezone / leap year**: calendar day counts and bucketing are computed in **UTC** (`Date.UTC`, `getUTC*`) so a node's day cell does not shift with the host timezone; February yields 29 days in a leap year, 28 otherwise.
- **Sorting equal or undefined keys**: `buildTable` sort is stable (equal keys keep input order) and total (`undefined` always sorts last, regardless of `asc`/`desc`).
- **Selection of an id never added**: `without` / `prune` are safe no-ops; `prune` returns the same instance when nothing is removed.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The package MUST be framework-agnostic and dependency-free — no DOM, no React/RN, no
  `@novaflow/api-client` import — exposing only pure `(data) → view-model` functions plus an immutable
  selection value object, so the identical logic is reused by web and mobile (Frontend Art. 6, Art. 7).
- **FR-002**: The package MUST consume a minimal `ViewNode` shape (`{ id, type, properties }`) to which the
  api-client's `GraphNode` is structurally assignable, so callers pass graph nodes straight in without an
  adapter while the package keeps no dependency on api-client.
- **FR-003**: `buildKanban` MUST group nodes by a chosen property into columns where declared columns appear
  first in declared order (rendered even when empty), values outside the declared set get their own appended
  columns, and nodes missing the group field land in a single trailing `Unassigned` column (label
  overridable).
- **FR-004**: `buildKanban` MUST place every input node in **exactly one** column — none dropped, none
  duplicated (the PARTITION property for Kanban).
- **FR-005**: `buildTable` MUST project nodes to rows over the supplied column definitions, reading each
  column's `field` (defaulting to its `key`; `id`/`type`/property names supported) to a display-string cell.
- **FR-006**: `buildTable` sorting MUST be **stable** (equal sort keys preserve input order) and **total**
  (`undefined` values sort last regardless of `asc`/`desc`), and the resulting row set MUST be a permutation
  of the input — no node dropped or duplicated.
- **FR-007**: `buildTimeline` MUST lay each dated node onto the supplied range as a fractional bar with
  `offset` clamped to `[0,1]` and `length` clamped so `offset + length ≤ 1` (the BOUNDS property), treating a
  node with only an end date as a zero-length marker and a node with a span ≤ 0 range as `offset=0,length=0`.
- **FR-008**: `buildTimeline` MUST route nodes with no parseable date to `unscheduled` (never drop them), so
  `bars ∪ unscheduled` equals the input set, once each.
- **FR-009**: `buildCalendar` MUST lay out one day cell per day of the requested `{ year, month }` computed in
  **UTC** (timezone-stable, leap-year-correct), bucket each dated node into its UTC day cell, route dated
  nodes outside the month to `outside` and undated nodes to `undated`, so `days ∪ outside ∪ undated` equals
  the input set, once each.
- **FR-010**: Date reading (`readDate` / `parseDate`) MUST accept an ISO date string or an epoch-ms number and
  return `undefined` for anything absent or unparseable (never `NaN`), so undated nodes are bucketed, not
  mispositioned.
- **FR-011**: `SelectionModel` MUST be immutable — every mutating operation (`with`, `without`, `toggle`,
  `withMany`, `cleared`, `prune`) returns a new model and never mutates the receiver — so it drops directly
  into React/Zustand state.
- **FR-012**: `SelectionModel.toggle` MUST be involutive (toggling the same id twice returns to the original
  membership), and `with`/`without`/`cleared`/`prune` MUST return the **same instance** when the operation
  would not change membership (referential no-op).
- **FR-013**: `SelectionModel.prune(existing)` MUST restrict the selection to ids still present in `existing`,
  so a selection never references a deleted node (no ghost selection).
- **FR-014**: The package MUST ship as an ESM library built by `tsup` with type declarations, re-exporting its
  build functions, view-model types, helper readers (`readString`, `readComparable`, `readDate`, `parseDate`),
  the `ViewNode` type, and the `UNASSIGNED` sentinel from a single `index.ts` barrel.

### Key Entities *(include if feature involves data)*

- **ViewNode**: the minimal input shape every transform consumes — `{ id, type, properties }`. The
  api-client `GraphNode` is structurally assignable to it, so graph nodes pass in unchanged.
- **KanbanView**: `{ groupBy, columns[] }` where each `KanbanColumn` is `{ key, label, cards: ViewNode[] }` —
  declared columns first, then discovered, then a trailing `UNASSIGNED` column.
- **TableView**: `{ columns: ColumnDef[], rows: TableRow[] }` where each `TableRow` is
  `{ id, node, cells: Record<string,string> }`; `ColumnDef` is `{ key, header, field? }` and `SortSpec` is
  `{ field, dir: 'asc'|'desc' }`.
- **TimelineView**: `{ range: {start,end}, bars: TimelineBar[], unscheduled: ViewNode[] }` where a
  `TimelineBar` is `{ id, node, offset, length, start, end }` with `offset, offset+length ∈ [0,1]`.
- **CalendarView**: `{ year, month, days: CalendarDay[], outside: ViewNode[], undated: ViewNode[] }` where a
  `CalendarDay` is `{ date: 'YYYY-MM-DD', day, nodes: ViewNode[] }`.
- **SelectionModel**: an immutable set of selected node ids shared across view blocks; ops return new models,
  with `prune` to drop ids of deleted nodes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Across Kanban, Calendar, and Timeline, a node count of N input nodes yields exactly N nodes
  across all buckets — 0% dropped, 0% duplicated — proven by the PARTITION invariant test over a mixed
  fixture exercising every bucket.
- **SC-002**: 100% of timeline bars satisfy `offset ≥ 0` and `offset + length ≤ 1` for any input dates,
  including dates outside the range (the BOUNDS property), with no divide-by-zero on a zero-span range.
- **SC-003**: `buildCalendar` produces the correct number of UTC day cells for every month including
  leap-year February (29 vs 28) and the day a node falls on does not shift with host timezone.
- **SC-004**: `buildTable` sort is stable and total in 100% of cases: equal keys keep input order, and
  `undefined` values land last under both `asc` and `desc`.
- **SC-005**: Every `SelectionModel` mutation leaves the source model unchanged, and a no-op mutation returns
  the same instance — verified for `with`/`without`/`toggle`/`prune`/`cleared`.
- **SC-006**: The package builds to ESM with type declarations and imports zero runtime dependencies
  (verifiable from `package.json` having no `dependencies` and the source importing only its own modules),
  so it is reusable unchanged by both the web and mobile shells.

## Assumptions

- The package is **pure and DOM-free by design**: it performs no rendering, no I/O, and no network — view
  rendering and selection wiring (`onClick → select`) live in the consuming web (023) and mobile (029)
  shells, not here. (Per the gap analysis, `SelectionModel` ships with tests but no view imports it yet; that
  wiring is a later feature, not this one.)
- Callers pass node arrays already scoped to the active workspace; this package does not enforce
  multi-tenancy or authorization — those are server-side and api-client concerns. View blocks operate purely
  on whatever node list they are handed.
- Dates are ISO strings or epoch-ms numbers; anything else is treated as "undated" and bucketed accordingly
  rather than rejected. All date math is UTC so it is deterministic regardless of where it runs.
- Kanban column ordering for unknown values is first-seen append order; the only guaranteed ordering is
  declared-columns-first then a trailing `UNASSIGNED` — callers that need a fixed unknown-value order declare
  those values up front.
- Selectable Kanban statuses / edge types and the column set are supplied by the caller (e.g. from the
  system's known task statuses); this package does not own that vocabulary.
- Safety invariant guarding this feature: **PARTITION** — every node lands in exactly one cell across
  Kanban / Calendar / Timeline (none dropped, none duplicated), plus the timeline **BOUNDS** property (bars
  stay within `[0,1]`) — proven by a named invariant test (Frontend constitution Art. 6 "Pure view models",
  inheriting platform Principle I "every feature proves at least one safety property with a named invariant").
