# Feature Specification: Dashboards & Reporting

**Feature Branch**: `049-dashboards-reporting`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-2 dashboard canvas + Lens-B dashboards + Bucket-1b reporting/export: a composable dashboard canvas of widgets (add/remove/arrange) built on Saved Views (045) + cross-widget filtering via selection.ts; today Insights is one fixed grid. Plus CSV/PDF export/reporting of forecasts, cycle-time, CPM, and boards (distinct from GDPR data export and usage dashboards)."

## User Scenarios & Testing *(mandatory)*

NovaFlow's analytics surface today is a single hard-coded Insights grid (`apps/web/src/components/insights-view.tsx`) that computes everything client-side and exports nothing. This epic replaces that with **composable Dashboards** — a user-arranged canvas of widgets, where each widget is backed by a Saved View (045) or a backend analytic (048), widgets cross-filter one another through the shared `SelectionModel` (`packages/view-blocks/src/selection.ts`), and any widget or whole report can be exported to CSV or PDF.

A Dashboard is itself a **node** in the graph (so it inherits workspace isolation, RBAC, sharing, audit, and time-travel for free), and each widget references a Saved View node or a named analytic via an edge. This keeps the feature graph-native rather than introducing a parallel storage model.

### User Story 1 - Build a composable dashboard from widgets (Priority: P1)

A workspace member opens a blank dashboard, adds widgets that each surface a Saved View or a built-in analytic (forecast, cycle-time, CPM, board), arranges them on a grid, renames the dashboard, and saves it so it persists and reloads exactly as arranged.

**Why this priority**: This is the MVP — without a persistent, arrangeable canvas of widgets there is no dashboard product. Everything else (cross-filtering, export, sharing) decorates this core. It directly retires the "Insights is one fixed grid" gap (gap analysis §3, row 022 Views) and the Lens-B "Dashboards (widget canvas)" item.

**Independent Test**: Create a dashboard, add three widgets of different kinds, move/resize them, save, reload the app, and confirm the dashboard, its widgets, and their layout return identically — delivering a usable custom analytics page on its own.

**Acceptance Scenarios**:

1. **Given** a member with an empty dashboard, **When** they add a widget bound to an existing Saved View and save, **Then** the dashboard persists and on reload renders that widget with the Saved View's current results.
2. **Given** a dashboard with several widgets, **When** the member drags a widget to a new grid position and resizes another, **Then** the new layout (position + size per widget) is persisted and restored on reload.
3. **Given** a dashboard widget, **When** the member removes it, **Then** the widget and its backing edge are gone from the dashboard but the underlying Saved View / analytic and any other dashboards referencing it are unaffected.
4. **Given** a member without `node:create` permission for dashboards, **When** they attempt to create or modify a dashboard, **Then** the server denies it with a machine-readable authorization error and the UI shows it without blank-screening.
5. **Given** a dashboard saved in workspace A, **When** a member of workspace B requests dashboards, **Then** workspace A's dashboard is never returned.

---

### User Story 2 - Cross-widget filtering by selection (Priority: P2)

A member clicks an item (e.g., a person, a status bucket, a project) in one widget; every other widget on the dashboard that can honor that selection re-scopes its data to the selected item(s), so the dashboard acts as one coordinated analytical view. Clearing the selection restores the full data.

**Why this priority**: Cross-filtering is the differentiating "composable" behavior that turns a wall of charts into an exploration tool, and it directly reuses the already-built but unwired `SelectionModel` (gap analysis §2 "Inter-block selection"). It depends on widgets existing (US1) but is independently demonstrable.

**Independent Test**: On a dashboard with two compatible widgets, click a value in widget A and confirm widget B's results narrow to that value; clear and confirm both return to full scope.

**Acceptance Scenarios**:

1. **Given** a dashboard with a board widget and a forecast widget, **When** the member selects an assignee chip in the board widget, **Then** the forecast widget recomputes for only that assignee's nodes and indicates it is filtered.
2. **Given** an active cross-widget selection, **When** the member clears the selection, **Then** all widgets revert to their unfiltered Saved View / analytic scope.
3. **Given** a selection referencing nodes that are later deleted, **When** the dashboard refreshes, **Then** the selection is pruned to existing nodes only and no widget references a deleted node.
4. **Given** a widget whose Saved View cannot be narrowed by the current selection's dimension, **When** a selection is active, **Then** that widget renders unfiltered and clearly indicates the selection does not apply to it (no error, no blank render).

---

### User Story 3 - Export a report to CSV (Priority: P2)

A member exports the data behind a single widget, or a whole dashboard, to CSV — covering forecasts, cycle-time, CPM/critical-path, and board contents — so the figures can be opened in a spreadsheet or attached to a status update.

**Why this priority**: CSV export is the lowest-effort, highest-utility half of the reporting gap (gap analysis §2a "Reporting / export (CSV/PDF)") and is a hard prerequisite floor for many B2B buyers. It is independent of PDF and of cross-filtering.

**Independent Test**: From a forecast widget, trigger CSV export and confirm a well-formed CSV downloads whose rows match the figures shown, scoped to any active filter/selection.

**Acceptance Scenarios**:

1. **Given** a forecast widget showing completion-probability figures, **When** the member exports it as CSV, **Then** a CSV downloads with a header row and one row per data point matching the rendered values.
2. **Given** a board widget, **When** the member exports it as CSV, **Then** the CSV contains one row per node with its visible columns (title, status, assignee, estimate, etc.).
3. **Given** a cycle-time or CPM widget, **When** the member exports it as CSV, **Then** the CSV reflects the same metric values and node references the widget displays.
4. **Given** an active cross-widget selection or dashboard filter, **When** the member exports a widget, **Then** the exported rows reflect the filtered scope, not the full dataset.
5. **Given** a member exporting, **When** the source data contains values with commas, quotes, or newlines, **Then** the CSV is correctly escaped and re-parses to the original values.

---

### User Story 4 - Export a dashboard to PDF (Priority: P3)

A member exports a whole dashboard (or a single widget) to a PDF that visually mirrors the on-screen layout — titles, charts/tables, the active filter scope, and workspace/date metadata — for archiving or sharing with stakeholders who do not use NovaFlow.

**Why this priority**: PDF is the "presentation-grade" half of reporting; it is valuable but heavier than CSV and not a correctness floor, so it ships after the data-export path. It depends on US1 (and benefits from US3's export pipeline) but is independently testable.

**Independent Test**: From a saved dashboard, trigger PDF export and confirm a PDF is produced containing each widget's title and rendered content plus the dashboard name and generation timestamp.

**Acceptance Scenarios**:

1. **Given** a saved dashboard with multiple widgets, **When** the member exports it to PDF, **Then** a PDF is produced that includes the dashboard title, every widget's title and content, and a generation timestamp.
2. **Given** an active filter/selection on the dashboard, **When** the member exports to PDF, **Then** the PDF states the applied filter scope so the figures are unambiguous.
3. **Given** a very large dashboard or dataset, **When** the member requests a PDF, **Then** the system either completes within the stated bound or returns a machine-readable "too large / try again" error rather than hanging or 500-ing.

---

### User Story 5 - Share and reuse a dashboard (Priority: P3)

A member shares a dashboard read-only with teammates (or via the existing ShareScope link mechanism), or clones an existing dashboard as a starting point. Shared viewers see only the nodes they are permitted to see; the dashboard never leaks data the sharer (or a guest) cannot access.

**Why this priority**: Dashboards are most valuable when shared, and the leak-proof `ShareScope` invariant already exists (gap analysis §2). This is a graph-native bonus that reuses sharing/RBAC rather than building new access logic, so it is lowest priority but high reuse.

**Independent Test**: Share a dashboard with a lower-privileged member and confirm they can view it but every widget's results are intersected with what that member is allowed to see; nodes outside their scope never appear.

**Acceptance Scenarios**:

1. **Given** a dashboard owner, **When** they share it read-only with another member, **Then** that member can open it but cannot modify its layout or widgets.
2. **Given** a shared dashboard whose widgets reference nodes the viewer cannot see, **When** the viewer opens it, **Then** those nodes are excluded from every widget's results and counts.
3. **Given** a member viewing any dashboard, **When** they clone it, **Then** a new independent dashboard node (with copied widgets/layout) is created owned by the cloner, leaving the original untouched.

---

### Edge Cases

- **Saved View deleted out from under a widget**: a widget references a Saved View node that no longer exists → the widget renders a clear "source unavailable" placeholder, the dashboard still loads, and the broken widget can be removed.
- **Empty dashboard**: a dashboard with zero widgets renders a first-run empty state with an "add widget" affordance, never a blank screen.
- **Empty analytic result**: a forecast/CPM widget whose underlying query returns no nodes renders an explicit "no data" state and exports an empty (header-only) CSV.
- **Concurrent layout edits**: two members rearrange the same dashboard simultaneously → layout changes converge deterministically (CRDT/LWW per Constitution IV) and at most one Conflict Card is produced for an unresolvable scalar; no member's save silently clobbers the other without a record.
- **Selection dimension mismatch**: selecting on a dimension a widget cannot filter (e.g., selecting a Goal when a widget is grouped by status) leaves that widget unfiltered with a visible "not applicable" hint.
- **Oversized export**: a CSV/PDF whose row/element count exceeds the configured cap returns a machine-readable error (or a truncated export with a clear notice), never a hang or 500.
- **Widget bound to an analytic not available on the backend**: if 048's backend analytic is unreachable, the widget shows a graceful error banner and other widgets keep working.
- **Cross-workspace reference attempt**: a widget or selection that references a node id from another workspace is rejected and never resolved.
- **Permission downgrade after share**: a viewer whose role is reduced after a dashboard was shared sees results re-scoped on next load; previously visible-but-now-forbidden nodes drop out.
- **Stale selection across reload**: a persisted/active selection that no longer matches any node is pruned to empty rather than producing dangling references.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST represent each dashboard as a `Dashboard` node carrying `workspace_id`, a human title, an ordered set of widget references, and per-widget layout (position + size).
- **FR-002**: Users MUST be able to create, rename, and delete a dashboard, subject to node RBAC; deletion MUST NOT delete the Saved Views or analytics its widgets referenced.
- **FR-003**: System MUST persist every widget as a reference (edge) from the `Dashboard` node to either a Saved View node (045) or a named backend analytic descriptor (048), never by copying the view's query into the widget.
- **FR-004**: Users MUST be able to add and remove widgets on a dashboard, and the change MUST persist and survive reload.
- **FR-005**: Users MUST be able to arrange widgets (move and resize) on a grid canvas, and the resulting layout MUST persist per widget and be restored identically on reload.
- **FR-006**: System MUST support at least these widget kinds: a Saved-View widget (board/table/timeline/calendar result), a forecast widget, a cycle-time widget, and a CPM/critical-path widget.
- **FR-007**: System MUST render each widget using the same view-blocks / analytics logic as the rest of the app (shared packages), not a dashboard-specific re-implementation of the math or rendering.
- **FR-008**: System MUST provide one shared selection state per open dashboard, built on the existing `SelectionModel`, such that selecting node(s) in one widget propagates to all widgets.
- **FR-009**: Widgets that can be scoped by the active selection's dimension MUST re-query/recompute for the selected node(s); widgets that cannot MUST render unfiltered with a visible "not applicable" indication and MUST NOT error.
- **FR-010**: System MUST allow clearing the selection, after which every widget reverts to its unfiltered scope.
- **FR-011**: System MUST prune the active selection to ids that still exist so no widget ever references a deleted node (per `SelectionModel.prune`).
- **FR-012**: Users MUST be able to export a single widget's underlying data to CSV, scoped to the active selection/filter.
- **FR-013**: Users MUST be able to export an entire dashboard to CSV (one logical section per widget) and to PDF (visual layout of all widgets).
- **FR-014**: CSV export MUST correctly escape values containing delimiters, quotes, and newlines so the file round-trips to the original values.
- **FR-015**: Export MUST cover forecasts, cycle-time, CPM/critical-path, and board contents, and MUST be distinct from GDPR/DSAR data export and from usage/billing dashboards.
- **FR-016**: PDF export MUST include the dashboard title, each widget's title and rendered content, the active filter scope, and a generation timestamp.
- **FR-017**: System MUST enforce a configurable upper bound on export size (rows for CSV, elements/pages for PDF) and return a machine-readable error (or a clearly-noticed truncation) when exceeded — never a 500 or a hang.
- **FR-018**: All dashboard reads, writes, widget resolution, selection resolution, and exports MUST be scoped to the caller's `workspace_id`; data from another workspace MUST never be reachable.
- **FR-019**: All dashboard mutations (create/update/delete, add/remove/move widget) MUST be authorized by the server as the sole authority via node RBAC; client role only drives UI affordances.
- **FR-020**: When a dashboard is shared, every widget's results MUST be intersected with what the viewer is permitted to see, using the existing leak-proof ShareScope, so a shared dashboard never exposes nodes the viewer (or sharer) cannot access.
- **FR-021**: Users MUST be able to clone a dashboard, producing an independent `Dashboard` node owned by the cloner with copied widgets and layout, leaving the original unchanged; the clone operation MUST be idempotency-keyed so a retried clone produces exactly one new dashboard.
- **FR-022**: Dashboard create/update/delete and widget add/remove MUST append an entry to the append-only audit log.
- **FR-023**: Concurrent edits to a dashboard's layout/title MUST converge deterministically; unresolvable scalar conflicts MUST produce exactly one Conflict Card with an owner and an audit entry (Constitution IV).
- **FR-024**: A widget whose backing Saved View or analytic is missing/unavailable MUST render a graceful placeholder/error and MUST NOT break the rest of the dashboard or blank-screen.
- **FR-025**: All dashboard and export API responses MUST use the `{ data, meta }` envelope and machine-readable error codes; invalid input MUST never return a 500.
- **FR-026**: An empty dashboard MUST render a first-run empty state with an add-widget affordance.
- **FR-027**: Dashboard and export logic that is shared across web and mobile MUST live in framework-agnostic packages (e.g., view-blocks / api-client / a reporting package), with React/RN components as thin presentation.

### Key Entities *(include if feature involves data)*

- **Dashboard (node, type `dashboard`)**: A composable canvas. Attributes: `workspace_id`, `created_by` (owner), title, ordered widget list with per-widget layout (grid position + size), and optional default-selection/filter. Inherits isolation, RBAC, audit, time-travel, and sharing as a graph node.
- **Widget (embedded in Dashboard layout + an edge)**: A placed reference on the canvas. Attributes: widget kind (saved-view | forecast | cycle-time | cpm | board), layout (x, y, w, h), and display options. Resolves its data through its outbound edge — it never stores its own query.
- **`dashboard_widget` edge (Dashboard → Saved View node)**: Binds a Saved-View-backed widget to its source View node (045). Carries the widget's layout/order so a removed widget is just a removed edge.
- **`dashboard_analytic` edge (Dashboard → analytic descriptor)**: Binds an analytic widget (forecast / cycle-time / CPM) to a named backend analytic (048) plus its parameters and a scoping query.
- **Saved View (node, type `view`, from 045)**: The reusable NovaQL query + render clause that a Saved-View widget surfaces; referenced, not duplicated.
- **Analytic result (transient)**: The forecast / cycle-time / CPM / board dataset produced by the backend analytics layer (048) for a widget, optionally narrowed by the active selection; the unit that CSV/PDF export serializes.
- **Selection (transient, per open dashboard)**: The shared `SelectionModel` instance over node ids that drives cross-widget filtering; never persisted as graph data, always pruned to existing nodes.
- **Export artifact (transient)**: A generated CSV or PDF representing one widget or a whole dashboard at its current filter scope, plus metadata (workspace, dashboard, timestamp, filter); not stored as a node by this epic.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member can build a dashboard with at least four widgets of differing kinds, arrange them, save, and reload with the exact same widgets and layout 100% of the time.
- **SC-002**: A selection made in one widget propagates to all compatible widgets and updates their results within 1 second on a workspace of 10,000 nodes.
- **SC-003**: 100% of CSV exports re-parse losslessly to the values shown on screen, including values containing commas, quotes, and newlines.
- **SC-004**: CSV and PDF exports of forecasts, cycle-time, CPM, and boards are available from both a single widget and a whole dashboard, with zero overlap or coupling to GDPR/DSAR export or usage dashboards.
- **SC-005**: No dashboard, widget result, or export ever includes a node from another workspace, and no shared dashboard ever exposes a node the viewer is not permitted to see (verified by invariant tests).
- **SC-006**: Every dashboard mutation produces exactly one audit-log entry, and a retried clone produces exactly one new dashboard (no duplicates).
- **SC-007**: A broken/missing widget source degrades to a placeholder while every other widget on the dashboard still renders — the dashboard never blank-screens, and no API call returns a 500 on bad input.
- **SC-008**: Exports exceeding the configured size cap return a machine-readable error or clearly-noticed truncation in under the stated bound, with zero hangs or 500s across a fuzz/large-dataset test.
- **SC-009**: A first-time user can go from an empty dashboard to a saved, populated dashboard without external help, evidenced by the empty state and add-widget flow being reachable in the UI.

## Assumptions

- **Saved Views (045) ship first**: this epic depends on Saved Views existing as `view` nodes with a persisted NovaQL + render clause; until 045 lands, Saved-View widgets are stubbed against that contract. (045 spec is currently a scaffold; we assume its slug-implied scope: persisted, queryable, shareable views.)
- **Backend analytics (048) ship first**: forecast, cycle-time, CPM, and throughput figures come from backend analytics routes (048), not from client-only computation, so mobile and large datasets are supported. The existing client-only `lib/insights` path is superseded, not extended.
- **Dashboards are graph nodes**: we deliberately model `Dashboard` as a node (not a new top-level table) so isolation, RBAC, audit, time-travel, and ShareScope apply without new access logic; this is the simpler graph-native choice.
- **Layout uses a fixed-column grid**: the canvas is a grid with per-widget x/y/w/h; pixel-perfect free-form positioning is out of scope for v1.
- **Drag-and-drop arrangement** is the target UX, but the persisted contract (per-widget layout) is independent of the specific DnD library, so arrangement can also be driven by tests without a pointer.
- **PDF generation runtime** is provided behind a port/adapter; if a heavy headless-render runtime is deferred, a simple adapter (e.g., server-side render to PDF of the same view-block output) satisfies the contract first (Constitution "ports before runtimes").
- **Export is synchronous for in-bound sizes**; very large exports return a machine-readable cap error rather than introducing an async job queue in v1.
- **Cross-widget selection is session/UI state**, never persisted graph data; only an optional default filter is stored on the dashboard.
- **Scope boundary**: this epic is the dashboard canvas + cross-widget filtering + CSV/PDF reporting only. It does NOT build the underlying analytics math (048), the Saved Views system (045), GDPR/DSAR export, or usage/billing dashboards — those are separate epics.
- **Safety invariant (trust spine)**: the named invariant this feature proves is **workspace + share isolation of dashboard results and exports** — no widget, selection, or export ever surfaces a node outside the caller's workspace or beyond what a shared viewer may see — complemented by **selection-never-references-a-deleted-node** (via `SelectionModel.prune`) and **export round-trip fidelity** for CSV.
