# Tasks: Dashboards & Reporting

**Input**: Design documents from `/specs/049-dashboards-reporting/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED. NovaFlow's constitution (I, "trust spine"; Development Workflow "invariant-first")
mandates that every feature ship at least one named safety-invariant test plus unit/integration coverage.
Test tasks below are therefore non-optional and use the Vitest projects `unit` / `integration` / `invariants`.

**Named safety invariants this epic proves**:

1. **Workspace + share isolation of dashboard results and exports** (SC-005, FR-018/020) — no dashboard,
   widget result, selection, or export ever surfaces a node outside the caller's `workspace_id` or beyond
   what a shared viewer may see. Proven by
   `apps/sync-server/src/dashboards-tenant-scope.invariant.test.ts` and
   `apps/sync-server/src/dashboards-share-scope.invariant.test.ts`.
2. **Selection never references a deleted node** (FR-011, edge cases "stale selection", "selection
   referencing nodes later deleted") — the cross-widget `SelectionModel` is always pruned to existing ids.
   Proven by `packages/reporting/src/selection-scope.invariant.test.ts`.
3. **CSV export round-trip fidelity** (FR-014, SC-003) — serialize→parse equals the original values for
   data containing commas, quotes, and newlines. Proven by
   `packages/reporting/src/csv-roundtrip.invariant.test.ts`.
4. **Export size cap is enforced** (FR-017, SC-008) — an oversized export returns a machine-readable error
   (or clearly-noticed truncation), never a hang or 500. Proven by
   `packages/reporting/src/export-cap.invariant.test.ts`.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US5); blank for Setup/Foundational/Polish
- All paths are absolute within the repo root `/Users/fwinfotech/NovaFlow`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Stand up the new `@novaflow/reporting` package and the workspace wiring all stories need.

- [ ] T001 Create the new package skeleton `packages/reporting/` with `package.json` (name
  `@novaflow/reporting`, type `module`, deps on `@novaflow/view-blocks`, `@novaflow/shared-kernel`,
  `@novaflow/graph-core` types only), `tsconfig.json` (extends root strict config), and `tsup.config.ts`
  mirroring an existing package (e.g. `packages/view-blocks/tsup.config.ts`).
- [ ] T002 [P] Add `@novaflow/reporting` to the pnpm workspace + Turborepo graph: register it in the root
  `pnpm-workspace.yaml`/`turbo.json` if needed and add it as a dependency of `apps/sync-server/package.json`,
  `apps/web/package.json`, and `apps/mobile/package.json`; run `pnpm install` so the workspace symlink exists.
- [ ] T003 [P] Create `packages/reporting/src/index.ts` as the empty public-export barrel (filled
  incrementally by later tasks) so the package builds from the start.

**Checkpoint**: `pnpm --filter @novaflow/reporting build` succeeds against an empty barrel.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared dashboard model, grid layout, server route registration scaffold, and audit/RBAC
wiring that EVERY user story builds on.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

- [ ] T004 [P] Define the framework-agnostic dashboard domain model in
  `packages/reporting/src/dashboard.ts`: `Dashboard` (id, `workspace_id`, `created_by`, title, ordered
  `widgets[]`, optional `defaultSelection`), `Widget` (id, kind `'saved-view'|'forecast'|'cycle-time'|'cpm'|'board'`,
  `layout {x,y,w,h}`, `sourceRef`, display options), and `WidgetKind` union — pure types + constructors,
  no infra. Export from `packages/reporting/src/index.ts`.
- [ ] T005 [P] Add the grid layout helper `packages/view-blocks/src/dashboard-layout.ts`: pure
  `place/move/resize` over `{x,y,w,h}` on a fixed-column grid with collision detection and deterministic
  normalization; export it from `packages/view-blocks/src/index.ts`.
- [ ] T006 [P] Unit test the grid layout helper in
  `packages/view-blocks/src/dashboard-layout.unit.test.ts` (place, move, resize, collision, idempotent
  normalize) — Vitest `unit` project.
- [ ] T007 [P] Unit test the dashboard model in `packages/reporting/src/dashboard.unit.test.ts`
  (construct, add/remove widget, reorder, clone produces a new id and copies layout) — `unit` project.
- [ ] T008 Extend `@novaflow/api-client` types in `packages/api-client/src/types.ts`: add `Dashboard`,
  `Widget`, `WidgetKind`, `WidgetLayout`, `AnalyticDescriptor`, `ExportFormat` (`'csv'|'pdf'`), and the
  request/response shapes for dashboard CRUD, widget add/remove/move, clone, and export — all under the
  `{ data, meta }` envelope contract.
- [ ] T009 Create the dashboard route module scaffold `apps/sync-server/src/routes-dashboards.ts`
  exporting a Fastify plugin that registers `/v1/dashboards*` with JSON-schema body validation, the
  `{ data, meta }` envelope, machine-readable error codes (never 500 on bad input), and the existing
  `guards.ts`/`context.ts` principal — handlers are stubbed and filled per story.
- [ ] T010 Register the new route groups in `apps/sync-server/src/routes.ts`: wire
  `routes-dashboards.ts` (and reserve registration points for `routes-analytics.ts` and
  `routes-export.ts` added in later phases) so they mount under `/v1` alongside existing routes.

**Checkpoint**: Foundation builds and typechecks; `/v1/dashboards` mounts (stubbed); user stories can begin.

---

## Phase 3: User Story 1 — Build a composable dashboard from widgets (Priority: P1) 🎯 MVP

**Goal**: A member creates a dashboard, adds widgets (saved-view + analytic), arranges them on a grid,
renames/saves, and it reloads identically — all server-authorized, workspace-scoped, and audited.

**Independent Test**: Create a dashboard, add three widgets of different kinds, move/resize them, save,
reload, and confirm the dashboard, widgets, and layout return identically.

### Tests for User Story 1 (write first, must FAIL before implementation)

- [ ] T011 [P] [US1] Invariant test
  `apps/sync-server/src/dashboards-tenant-scope.invariant.test.ts`: a member of workspace B never receives
  workspace A's dashboards, widget results, or counts across read/list/get (SC-005, FR-018). Mirror the
  pattern in the existing `apps/sync-server/src/api-tenant-scope.invariant.test.ts`. — `invariants` project.
- [ ] T012 [P] [US1] Integration test
  `apps/sync-server/src/routes-dashboards.integration.test.ts`: create → add widgets → move/resize → get
  round-trips the exact layout; delete a widget removes only its edge; deny create/update without
  `node:create`/ownership returns a typed authz error (not 500); every mutation appends one `audit_log`
  row (FR-002/004/005/019/022, SC-001/006). DB-backed; skip cleanly when `TEST_DATABASE_URL` unset. —
  `integration` project.
- [ ] T013 [P] [US1] Unit test `packages/reporting/src/widget-resolution.unit.test.ts`: resolving a widget
  to a Saved View node ref vs an analytic descriptor, and a missing source yields a typed
  "source-unavailable" result rather than throwing (FR-003/024). — `unit` project.

### Implementation for User Story 1

- [ ] T014 [P] [US1] Implement widget resolution in `packages/reporting/src/widget-resolution.ts`: map a
  `Widget` to its outbound edge target (Saved View node id or `AnalyticDescriptor`) and return a typed
  resolution result including the graceful `source-unavailable` case; export from `index.ts` (FR-003/024).
- [ ] T015 [US1] Implement dashboard CRUD handlers in `apps/sync-server/src/routes-dashboards.ts`:
  `POST/GET/PATCH/DELETE /v1/dashboards(/:id)` creating/reading a `type='dashboard'` node via
  `@novaflow/graph-core` GraphService, all scoped to `workspace_id`; PATCH enforces `created_by` ownership
  + `PolicyService.assertCan('node:update')`; DELETE removes the dashboard node and its `dashboard_widget`/
  `dashboard_analytic` edges but never the referenced Saved Views/analytics (FR-001/002/018/019).
- [ ] T016 [US1] Implement widget add/remove/move in `apps/sync-server/src/routes-dashboards.ts`:
  `POST /v1/dashboards/:id/widgets` (create a `dashboard_widget` or `dashboard_analytic` edge carrying
  `{x,y,w,h}` + order in edge properties), `DELETE .../widgets/:widgetId` (drop the edge),
  `PATCH .../widgets/:widgetId` (update layout via `view-blocks` `dashboard-layout` helper) — each
  authorized server-side and workspace-scoped (FR-003/004/005).
- [ ] T017 [US1] Append an `audit_log` entry on every dashboard create/update/delete and widget
  add/remove/move via `@novaflow/audit` AuditService inside `apps/sync-server/src/routes-dashboards.ts`
  (FR-022, SC-006).
- [ ] T018 [P] [US1] Extend `@novaflow/api-client` in `packages/api-client/src/client.ts` with typed
  methods `createDashboard`, `getDashboard`, `listDashboards`, `updateDashboard`, `deleteDashboard`,
  `addWidget`, `removeWidget`, `moveWidget` (unwrapping `.data`, mapping `{ error: { code } }` to typed
  errors); add unit coverage in `packages/api-client/src/dashboards.unit.test.ts`; export from
  `packages/api-client/src/index.ts` (FR-019/025, Constitution X). — `unit` project.
- [ ] T019 [P] [US1] Build the web canvas `apps/web/src/components/dashboard-canvas.tsx`: grid render,
  add/remove/move/resize widgets, dashboard rename, and the first-run empty state with an "add widget"
  affordance; wrap each widget in the existing `apps/web/src/components/error-boundary.tsx` so one failure
  never blank-screens (FR-005/024/026, SC-007/009).
- [ ] T020 [P] [US1] Build `apps/web/src/components/widget-frame.tsx` (title bar, source-unavailable
  placeholder, per-widget action slot) and `apps/web/src/components/add-widget-dialog.tsx` (pick a Saved
  View or a named analytic) (FR-006/024/026).
- [ ] T021 [P] [US1] Build the saved-view widget `apps/web/src/components/widget-saved-view.tsx` rendering
  via the existing `@novaflow/view-blocks` builders (kanban/table/timeline/calendar) — no re-implemented
  rendering (FR-006/007).
- [ ] T022 [P] [US1] Add the data hooks `apps/web/src/hooks/use-dashboard.ts` (TanStack Query load/save
  through `@novaflow/api-client`) and extend `apps/web/src/store/` with dashboard view state (FR-007/027).
- [ ] T023 [US1] Retire the fixed grid: replace `apps/web/src/components/insights-view.tsx` usage with
  `dashboard-canvas.tsx` in `apps/web/src/components/app-shell.tsx`, and update/remove the obsolete
  `apps/web/src/components/insights-view.unit.test.tsx` (the client-only `lib/insights` path is superseded).
  Epic 049 is the OWNER of the final retirement of `insights-view.tsx`/`lib/insights.ts`; epic 048's web
  refactor was interim.
- [ ] T024 [P] [US1] Add the read-only mobile selector `apps/mobile/src/selectors/dashboard.ts` over
  `@novaflow/reporting` so mobile renders the same dashboard model (FR-027, Constitution X).

**Checkpoint**: US1 is fully functional — dashboards persist, reload identically, are workspace-isolated,
server-authorized, and audited; the tenant-scope invariant passes. This is the MVP.

---

## Phase 4: User Story 2 — Cross-widget filtering by selection (Priority: P2)

**Goal**: Selecting node(s) in one widget re-scopes every compatible widget; incompatible widgets show a
"not applicable" hint; clearing restores full scope; selection is always pruned to existing nodes.

**Independent Test**: On a dashboard with two compatible widgets, click a value in widget A and confirm
widget B narrows to it; clear and confirm both return to full scope.

### Tests for User Story 2 (write first, must FAIL before implementation)

- [ ] T025 [P] [US2] Invariant test `packages/reporting/src/selection-scope.invariant.test.ts`: after
  pruning, the active `SelectionModel` never references a deleted node id, and a stale selection prunes to
  empty rather than leaving dangling refs (FR-011, edge cases "stale selection", "selection referencing
  nodes later deleted"). — `invariants` project.
- [ ] T026 [P] [US2] Unit test `packages/reporting/src/selection-scope.unit.test.ts`: a selection on a
  dimension a widget can honor narrows its scope; a dimension it cannot honor returns "not-applicable"
  (no error); clearing restores full scope (FR-008/009/010). — `unit` project.

### Implementation for User Story 2

- [ ] T027 [US2] Implement the selection→scope mapper in `packages/reporting/src/selection-scope.ts`:
  given a `SelectionModel` (from `packages/view-blocks/src/selection.ts`) and a resolved widget, decide
  `applies?` and produce a narrowed query scope, or a `not-applicable` marker; prune the selection to
  existing node ids via `SelectionModel.prune`. Export from `index.ts` (FR-008/009/010/011).
- [ ] T028 [P] [US2] Add the shared selection state hook
  `apps/web/src/hooks/use-dashboard-selection.ts`: one Zustand-backed `SelectionModel` per open dashboard,
  exposing select/clear and the pruned selection to all widgets (FR-008/010/011).
- [ ] T029 [US2] Wire selection into the canvas in `apps/web/src/components/dashboard-canvas.tsx`: feed
  the shared selection to every widget and re-render compatible widgets on change (FR-008).
- [ ] T030 [P] [US2] Make the saved-view widget `apps/web/src/components/widget-saved-view.tsx`
  selection-aware: narrow its view-block result when the selection applies, else render unfiltered with a
  visible "selection not applicable" indicator (FR-009).
- [ ] T031 [P] [US2] Build the analytic widgets selection-aware:
  `apps/web/src/components/widget-forecast.tsx`, `apps/web/src/components/widget-cycle-time.tsx`,
  `apps/web/src/components/widget-cpm.tsx` — each re-requests its analytic for the selected node(s) when
  applicable, else renders full scope with the "not applicable" hint (FR-006/007/009). (Analytic data is
  served by US-shared routes in Phase 5 group; widgets degrade gracefully if the analytic is unavailable —
  FR-024.)

**Checkpoint**: US1 + US2 work independently — cross-widget filtering is live, incompatible widgets degrade
cleanly, and the selection-prune invariant passes.

---

## Phase 5: User Story 3 — Export a report to CSV (Priority: P2)

**Goal**: Export a single widget or a whole dashboard to a well-formed, correctly-escaped CSV covering
forecasts, cycle-time, CPM, and board contents, scoped to the active selection/filter, with a size cap.

**Independent Test**: From a forecast widget, trigger CSV export and confirm a well-formed CSV downloads
whose rows match the figures shown, scoped to any active filter.

### Analytics route surface (shared prerequisite for export of analytic widgets)

- [ ] T032 [US3] Create `apps/sync-server/src/routes-analytics.ts`: add only `/v1/analytics/cpm` and
  `/v1/analytics/board` routes that EXTEND epic 048's `@novaflow/analytics` contract (reusing its DTOs),
  composing `@novaflow/scheduling` for CPM — forecast/cycle-time are NOT re-implemented here, they come
  from 048's `/v1/analytics/summary`. Scope to `workspace_id`, return the `{ data, meta }` envelope with a
  typed error when an analytic is unavailable (never 500); register it in `apps/sync-server/src/routes.ts`
  (FR-006/007/018/024/025).
- [ ] T033 [P] [US3] Integration test `apps/sync-server/src/routes-analytics.integration.test.ts`: each
  analytic returns workspace-scoped results, honors an optional selection scope, and returns a typed error
  (not 500) when an analytic is unreachable (FR-007/018/024). — `integration` project.

### Tests for CSV export (write first, must FAIL before implementation)

- [ ] T034 [P] [US3] Invariant test `packages/reporting/src/csv-roundtrip.invariant.test.ts`:
  serialize→parse equals the original values for fields containing commas, quotes, and newlines (FR-014,
  SC-003). — `invariants` project.
- [ ] T035 [P] [US3] Invariant test `packages/reporting/src/export-cap.invariant.test.ts`: an export whose
  row count exceeds the configured cap returns a machine-readable cap error (or clearly-noticed
  truncation), never a hang or throw (FR-017, SC-008). — `invariants` project.
- [ ] T036 [P] [US3] Unit test `packages/reporting/src/csv.unit.test.ts` (RFC-4180 escaping: empty rows,
  header-only for empty analytics, embedded delimiters) and `packages/reporting/src/export.unit.test.ts`
  (widget/dashboard → CSV artifact, filter scope applied, cap enforcement). — `unit` project.

### Implementation for User Story 3

- [ ] T037 [P] [US3] Implement the RFC-4180 CSV serializer in `packages/reporting/src/csv.ts` (escape
  comma/quote/newline, lossless round-trip); export from `index.ts` (FR-014).
- [ ] T038 [US3] Implement the export builder in `packages/reporting/src/export.ts`: turn a resolved
  widget (or a whole dashboard, one logical CSV section per widget) at its current selection/filter scope
  into a CSV artifact, enforcing the configurable size cap with a typed cap error; covers forecast,
  cycle-time, CPM, and board datasets and is explicitly separate from GDPR/DSAR export (FR-012/013/015/017).
- [ ] T039 [US3] Create `apps/sync-server/src/routes-export.ts`: `POST /v1/dashboards/:id/export` and
  `POST /v1/analytics/*/export` producing CSV (PDF added in US4), workspace-scoped, applying the active
  selection, returning a typed cap error (never 500/hang); register in `apps/sync-server/src/routes.ts`
  (FR-012/013/017/018/025).
- [ ] T040 [P] [US3] Integration test `apps/sync-server/src/routes-export.integration.test.ts`: CSV export
  of a forecast/board/cycle-time/CPM widget and of a whole dashboard matches the analytic values, reflects
  the active selection scope, and returns a typed cap error past the limit (FR-012/013/015/017, SC-004/008).
  — `integration` project.
- [ ] T041 [P] [US3] Add `exportWidget`/`exportDashboard` (format `csv`) methods to
  `packages/api-client/src/client.ts` and wire a per-widget + whole-dashboard "Export CSV" action into
  `apps/web/src/components/widget-frame.tsx` and `apps/web/src/components/dashboard-canvas.tsx`,
  downloading the artifact at the active filter scope (FR-012/013).

**Checkpoint**: US1–US3 work independently — CSV export of every widget kind and whole dashboards is
lossless, scoped, and cap-bounded; the round-trip and cap invariants pass.

---

## Phase 6: User Story 4 — Export a dashboard to PDF (Priority: P3)

**Goal**: Export a whole dashboard (or a single widget) to a PDF mirroring the on-screen layout with
titles, content, the active filter scope, and workspace/date metadata, behind a swappable port.

**Independent Test**: From a saved dashboard, trigger PDF export and confirm a PDF containing each widget's
title and content plus the dashboard name and generation timestamp.

### Tests for User Story 4 (write first, must FAIL before implementation)

- [ ] T042 [P] [US4] Unit test `packages/reporting/src/pdf-port.unit.test.ts`: the deterministic
  table/section `PdfRenderer` adapter emits the dashboard title, every widget title + content, the active
  filter scope, and a generation timestamp; oversized → typed cap error (FR-016/017, SC-008). — `unit`.

### Implementation for User Story 4

- [ ] T043 [US4] Define the `PdfRenderer` PORT and a deterministic table/section adapter in
  `packages/reporting/src/pdf-port.ts` ("ports before runtimes" — no headless browser in v1); export from
  `index.ts` (FR-016, Constitution VII/X).
- [ ] T044 [US4] Extend `packages/reporting/src/export.ts` to render a dashboard/widget to a PDF artifact
  via the `PdfRenderer` port, including title, per-widget content, active filter scope, and timestamp, with
  an element/page cap returning a typed error (FR-013/016/017).
- [ ] T045 [US4] Add the `pdf` format branch to `POST /v1/dashboards/:id/export` and
  `POST /v1/analytics/*/export` in `apps/sync-server/src/routes-export.ts`, returning a typed
  "too large / try again" error past the cap, never a hang or 500 (FR-013/016/017, SC-008).
- [ ] T046 [P] [US4] Extend `apps/sync-server/src/routes-export.integration.test.ts` with PDF cases: a
  PDF artifact is produced with title/widget content/filter scope/timestamp, and oversized requests return
  a typed cap error (FR-016/017, SC-008). — `integration` project.
- [ ] T047 [P] [US4] Add `format: 'pdf'` to the api-client export methods in
  `packages/api-client/src/client.ts` and a "Export PDF" action in
  `apps/web/src/components/dashboard-canvas.tsx` (whole dashboard) and
  `apps/web/src/components/widget-frame.tsx` (single widget) (FR-013/016).

**Checkpoint**: US1–US4 work independently — PDF export mirrors the dashboard with metadata, behind a port
swappable for a future heavy runtime, and respects the cap.

---

## Phase 7: User Story 5 — Share and reuse a dashboard (Priority: P3)

**Goal**: Share a dashboard read-only (or via ShareScope) so viewers see only permitted nodes in every
widget, and clone a dashboard into an independent owned copy idempotently.

**Independent Test**: Share a dashboard with a lower-privileged member; confirm they can view it but every
widget's results intersect with what they may see, and no out-of-scope node ever appears.

### Tests for User Story 5 (write first, must FAIL before implementation)

- [ ] T048 [P] [US5] Invariant test `apps/sync-server/src/dashboards-share-scope.invariant.test.ts`: a
  shared dashboard's widget results, counts, and exports are intersected with the viewer's permitted set
  via `ShareScope`; a node the viewer cannot see never appears, including after a post-share permission
  downgrade (SC-005, FR-020, edge case "permission downgrade after share"). — `invariants` project.
- [ ] T049 [P] [US5] Integration test extending
  `apps/sync-server/src/routes-dashboards.integration.test.ts`: read-only sharing prevents layout/widget
  mutation by the viewer; clone creates a new independent dashboard owned by the cloner with copied
  widgets/layout, leaving the original untouched; a retried clone with the same `Idempotency-Key` produces
  exactly one new dashboard (FR-021, SC-006). — `integration` project.

### Implementation for User Story 5

- [ ] T050 [US5] Implement read-only share + share-scoped resolution in
  `apps/sync-server/src/routes-dashboards.ts` (and the export/analytics handlers): intersect every widget's
  resolved nodes with `ShareScope.forShare` from `@novaflow/permissions`, and reject share/viewer mutations
  with a typed authz error (FR-019/020).
- [ ] T051 [US5] Implement `POST /v1/dashboards/:id/clone` in `apps/sync-server/src/routes-dashboards.ts`:
  create a new `type='dashboard'` node owned by the cloner with copied widget edges/layout, guarded by the
  existing `registerIdempotency` claim-first path so a retried clone yields exactly one new dashboard; append
  an `audit_log` entry (FR-021, SC-006). Use the clone helper from `packages/reporting/src/dashboard.ts`.
- [ ] T052 [P] [US5] Add `cloneDashboard` and `shareDashboard` methods (carrying `Idempotency-Key`) to
  `packages/api-client/src/client.ts`, and surface "Clone" + "Share read-only" actions plus a read-only
  rendering mode in `apps/web/src/components/dashboard-canvas.tsx` (FR-019/020/021).

**Checkpoint**: All five user stories are independently functional; both isolation invariants
(tenant-scope + share-scope) pass.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Concurrency convergence, conflict handling, docs, and final gate.

- [ ] T053 [P] Concurrency: ensure dashboard layout/title edits ride the CRDT LWW/observed-remove path via
  `@novaflow/crdt` and that an unresolvable scalar (e.g. title) produces exactly one Conflict Card with an
  owner + audit entry via `@novaflow/conflicts`; add coverage in
  `apps/sync-server/src/routes-dashboards.integration.test.ts` for the concurrent-layout-edit edge case
  (FR-023, Constitution IV, edge case "concurrent layout edits").
- [ ] T054 [P] Performance check for SC-002: assert selection→scope propagation + compatible-widget
  recompute stays within the 1 s budget on a 10k-node fixture in
  `packages/reporting/src/selection-scope.unit.test.ts` (bound the in-memory id-set intersection).
- [ ] T055 [P] Update `specs/049-dashboards-reporting/quickstart.md` and the agent context with the new
  `/v1/dashboards*`, `/v1/analytics/*`, and export routes and the `@novaflow/reporting` package surface.
- [ ] T056 Finalize `packages/reporting/src/index.ts`, `packages/view-blocks/src/index.ts`, and
  `packages/api-client/src/index.ts` public exports; remove the retired `apps/web/src/lib/insights.ts`
  client-only path now that analytics are server-backed.
- [ ] T057 Run the hard gate: `pnpm turbo run typecheck lint build` plus Vitest `unit` + `integration` +
  `invariants` projects; resolve any failures so the epic is gate-green before merge.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories.
- **User Story 1 (Phase 3)**: Depends on Foundational. The MVP; deliver and validate before others.
- **User Story 2 (Phase 4)**: Depends on Foundational + US1 (widgets must exist to cross-filter), but is
  independently testable once US1 widgets render.
- **User Story 3 (Phase 5)**: Depends on Foundational + US1; the analytics route surface (T032) is a
  shared prerequisite also leaned on by US2's analytic widgets and US4. Independent of US2/US4.
- **User Story 4 (Phase 6)**: Depends on Foundational + US1 + the export builder/routes from US3 (T038/T039).
- **User Story 5 (Phase 7)**: Depends on Foundational + US1 (and reuses the export/analytics handlers for
  share-scoped results). Independent of US2/US4.
- **Polish (Phase 8)**: Depends on all targeted user stories being complete.

### User Story Dependencies

- US1 (P1): after Foundational; no dependency on other stories.
- US2 (P2): after US1 (widgets to filter); does not block US3/US4/US5.
- US3 (P2): after US1; introduces the analytics routes (T032) that US2's analytic widgets and US4 consume.
- US4 (P3): after US1 + US3's export pipeline.
- US5 (P3): after US1; reuses export/analytics handlers for share-scoping.

### Within Each User Story

- Tests are written first and must FAIL before implementation (constitution: invariant-first).
- Package model/logic (`packages/reporting`, `packages/view-blocks`) before server routes.
- Server routes before api-client methods; api-client before web/mobile components.
- Story complete and its checkpoint green before moving to the next priority.

### Parallel Opportunities

- **Setup**: T002 and T003 ([P]) run in parallel after T001 creates the package skeleton.
- **Foundational**: T004, T005, T006, T007 ([P]) are independent files and run in parallel; T008 (types),
  then T009 → T010 (routes scaffold) follow.
- **US1**: all test tasks T011–T013 ([P]) run together first; then T014 ([P]); server T015→T016→T017 are
  sequential (same file `routes-dashboards.ts`); web/client tasks T018–T022 and T024 ([P]) parallelize
  across distinct files; T023 (app-shell swap) after the canvas exists.
- **US2**: T025, T026 ([P]) together; T027 then web tasks — T028, T030, T031 ([P]) are distinct files,
  T029 edits the canvas after T028.
- **US3**: T033, T034, T035, T036 ([P]) together; serializer T037 ([P]); T038→T039 sequential; T040, T041
  ([P]) after routes exist.
- **US4**: T042 ([P]) first; T043→T044→T045 sequential (port → export → route); T046, T047 ([P]) after.
- **US5**: T048, T049 ([P]) together; T050→T051 sequential (same `routes-dashboards.ts`); T052 ([P]) after.
- **Polish**: T053, T054, T055 ([P]) run in parallel; T056 then T057 (the gate) last.
- **Cross-story**: once Foundational completes, US1 must land first; thereafter US2, US3, and US5 can be
  staffed in parallel (US4 waits on US3's export pipeline), since they touch largely distinct files
  (`selection-scope` / `csv`+`export` / share+clone handlers) and append-only, conflict-free edges.
