# Quickstart: Dashboards & Reporting (049)

## Package surface — `@novaflow/reporting` (NEW, framework-agnostic, browser+server safe)

- **Dashboard model** (`dashboard.ts`): `Dashboard`, `Widget`, `WidgetKind`, `WidgetLayout`,
  `makeDashboard`, `addWidget`, `removeWidget`, `moveWidget`, `reorderWidgets`, `cloneDashboard`,
  `normalizeOrder`, `isWidgetKind`.
- **Widget resolution** (`widget-resolution.ts`): `resolveWidget(widget, ctx)` → `saved-view` |
  `analytic` | `source-unavailable` (never throws — FR-024).
- **Selection → scope** (`selection-scope.ts`): `scopeForWidget(selection, resolution, existingIds)`
  and `pruneSelection` — the selection is always pruned to existing ids (FR-011).
- **CSV** (`csv.ts`): `serializeCsv` / `parseCsv` / `escapeField` — lossless RFC-4180 round-trip (FR-014).
- **PDF port** (`pdf-port.ts`): `PdfRenderer` port + `TableSectionPdfRenderer` deterministic adapter.
- **Export builder** (`export.ts`): `buildExport` / `buildCsvExport` / `buildPdfExport` with a typed
  `QUOTA_EXCEEDED` cap error (FR-017). `DEFAULT_CSV_ROW_CAP` = 50000, `DEFAULT_PDF_ELEMENT_CAP` = 10000.

`@novaflow/view-blocks` is extended with the pure grid-layout helper (`place`/`move`/`resize`/`normalize`
/`collides`/`clampCell`, `COLUMNS`).

## Routes (all `/v1`, `{ data, meta }` envelope, machine-readable error codes)

Dashboards (`routes-dashboards.ts`) — a dashboard is a `dashboard` NODE; widgets are
`dashboard_widget` (→ a `View` node) / `dashboard_analytic` (self) EDGES:

- `POST /v1/dashboards` · `GET /v1/dashboards` · `GET /v1/dashboards/:id` · `PATCH /v1/dashboards/:id`
  (owner-only) · `DELETE /v1/dashboards/:id` (owner-only; never deletes the sources)
- `POST /v1/dashboards/:id/widgets` · `DELETE …/widgets/:widgetId` · `PATCH …/widgets/:widgetId` (layout)
- `POST /v1/dashboards/:id/clone` (Idempotency-Key → exactly one new dashboard)
- `POST /v1/dashboards/:id/share` (read-only member share) · `GET /v1/dashboards/:id/resolve`
  (ShareScope-intersected `visibleViewIds`)

Analytics (`routes-analytics.ts`, EXTENDS 048's `@novaflow/analytics` contract):
`POST /v1/analytics/cpm` · `POST /v1/analytics/board` (forecast/cycle-time stay on 048's
`/v1/analytics/summary`).

Export (`routes-export.ts`): `POST /v1/dashboards/:id/export` (`format: csv|pdf`, optional `widgetId`,
`selection`, `rowCap`/`elementCap`) · `POST /v1/analytics/:metric/export`.

## Client (`@novaflow/api-client`)

`createDashboard`, `getDashboard`, `listDashboards`, `updateDashboard`, `deleteDashboard`, `addWidget`,
`removeWidget`, `moveWidget`, `cloneDashboard`, `shareDashboard`, `exportWidget`, `exportDashboard`,
`getCpm`, `getBoard`.

## Web / mobile

- Web: `DashboardCanvas` (replaces the retired `insights-view.tsx`) at `/insights`, plus `widget-frame`,
  `widget-saved-view`, `widget-forecast`, `widget-cycle-time`, `widget-cpm`, `add-widget-dialog`, and
  the `use-dashboard` / `use-dashboard-selection` hooks. Each widget is wrapped in `ErrorBoundary`.
- Mobile: `apps/mobile/src/selectors/dashboard.ts` (read-only view-model over `@novaflow/reporting`).

The client-only `apps/web/src/lib/insights.ts` analytics path is RETIRED (analytics are server-backed).

## Named safety invariants

1. `dashboards-tenant-scope.invariant.test.ts` + `dashboards-share-scope.invariant.test.ts` — workspace
   + share isolation of dashboard results/exports.
2. `selection-scope.invariant.test.ts` — selection never references a deleted node.
3. `csv-roundtrip.invariant.test.ts` — CSV serialize→parse fidelity.
4. `export-cap.invariant.test.ts` — export size cap is enforced (typed error, never a hang/500).
