# Implementation Plan: Dashboards & Reporting

**Branch**: `049-dashboards-reporting` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/049-dashboards-reporting/spec.md`

## Summary

Replace the single hard-coded Insights grid (`apps/web/src/components/insights-view.tsx` + client-only
`apps/web/src/lib/insights.ts`) with a **composable dashboard canvas**: a user-arranged grid of widgets
where each widget references a Saved View node (045) or a named backend analytic descriptor (048) via an
edge, widgets cross-filter through the existing `SelectionModel` (`packages/view-blocks/src/selection.ts`),
and any widget or whole dashboard exports to CSV/PDF.

Technical approach, graph-native by Constitution I: a **Dashboard is a node** (`type: 'dashboard'`) so it
inherits workspace isolation, RBAC, audit, time-travel, and ShareScope with no parallel storage. Widgets
are `dashboard_widget` / `dashboard_analytic` **edges** (Dashboard → Saved View node / analytic descriptor)
carrying layout in edge properties; the dashboard node holds the ordered widget list + grid layout. A new
framework-agnostic **`packages/reporting`** owns the dashboard model, widget resolution, the
selection→scope mapper, and CSV/PDF serialization behind a port; **`packages/view-blocks`** is extended
with a small dashboard layout model that reuses the existing block builders (kanban/table/timeline/calendar)
and `SelectionModel`. The sync-server gains `/v1/dashboards*`, `/v1/analytics/*` (built on epic 048's
`@novaflow/analytics` contract, reusing its DTOs; 049 ADDS only the CPM and board metrics — composing
`@novaflow/scheduling` — as an extension of that contract, NOT a second analytics surface), and
`/v1/dashboards/:id/export` + `/v1/analytics/*/export`. Web (`apps/web`) gets a `DashboardCanvas` +
widget components replacing the fixed Insights page; mobile (`apps/mobile`) consumes the same `reporting`
selectors read-only. All writes flow through `@novaflow/api-client`; clone is idempotency-keyed; every
mutation appends to `audit_log`.

## Technical Context

**Language/Version**: TypeScript (strict mode), Node.js runtime on the server, React 19 on web, bare
React Native on mobile. pnpm workspaces + Turborepo monorepo at `/Users/fwinfotech/NovaFlow`.

**Primary Dependencies**:
- Server: Fastify + `ws` (`apps/sync-server`), raw `pg` via `@novaflow/database`, JSON-schema body
  validation (Fastify schema), envelope/clock from `@novaflow/shared-kernel`.
- Domain (extended/new): `@novaflow/view-blocks` (SelectionModel + block builders), `@novaflow/reporting`
  (NEW — dashboard model, widget resolution, CSV/PDF ports), `@novaflow/forecasting` (Monte-Carlo
  forecast — exists, not yet routed), `@novaflow/scheduling` (CPM/critical-path — exists, not yet routed),
  `@novaflow/permissions` (PolicyService + ShareScope), `@novaflow/audit` (AuditService), `@novaflow/graph-core`
  (GraphService nodes/edges), `@novaflow/novaql` (Saved-View query execution for analytic scoping).
- Client: `@novaflow/api-client` (NovaFlowClient, offline queue, idempotency), React 19 + Vite + TanStack
  Query + Zustand (web); bare React Native (mobile) consuming shared selectors.
- PDF: a `PdfRenderer` **port** in `@novaflow/reporting` with a deterministic table/section adapter first
  ("ports before runtimes"); a headless-render adapter can be swapped in later without touching routes.

**Storage**: PostgreSQL via raw `pg` + hand-written migration runner (`packages/database`). Tables reused
as-is: `nodes` (Dashboard rows, `type='dashboard'`), `edges` (`dashboard_widget` / `dashboard_analytic`),
`audit_log` (append-only), `idempotency_keys` (clone + export-job key). No new top-level tables; export
artifacts are transient (streamed in the response), not stored as nodes.

**Testing**: Vitest with the three configured projects — `unit`, `integration` (DB-backed, skip cleanly
when `TEST_DATABASE_URL` unset), and `invariants`. New tests live beside their code as
`*.unit.test.ts`, `*.integration.test.ts`, `*.invariant.test.ts` matching the repo convention.

**Target Platform**: Linux/Node server (`apps/sync-server`); modern browsers via Vite SPA (`apps/web`);
iOS/Android via bare React Native (`apps/mobile`). Shared logic is platform-agnostic packages.

**Project Type**: Web service + web SPA + mobile app over a shared domain-package core (hexagonal).

**Performance Goals**: SC-002 — a selection in one widget propagates to all compatible widgets and updates
results within 1 s on a 10,000-node workspace (selection→scope is an in-memory id-set intersection plus a
re-query bounded by the widget's existing Saved-View/analytic cost). SC-008 — exports complete or return a
cap error within a stated bound (default cap, e.g. 50k CSV rows / 100 PDF widgets), never a hang or 500.

**Constraints**: `{ data, meta }` envelope + machine-readable error codes on every response; never 500 on
bad input (Constitution IX). All reads/writes/exports scoped to `workspace_id` (II). Server is sole authz
authority (III). `audit_log`/`crdt_ops` append-only — no UPDATE/DELETE (V). Clone + export carry
`Idempotency-Key` (VI). No new client logic duplicated per platform — it lives in packages (X). Strict TS
+ boundary validation throughout.

**Scale/Scope**: A dashboard holds up to ~50 widgets; a workspace up to ~10k nodes for the perf target;
widget kinds in v1: saved-view (board/table/timeline/calendar), forecast, cycle-time, CPM/critical-path,
board. ~1 new package, ~4 new server route groups, ~6 new web components, shared mobile selectors.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | Status | How this epic honors it |
|---|-----------|--------|--------------------------|
| I | Graph integrity & invariants | **PASS** | Dashboard is a `node`; widgets are `edges` (`dashboard_widget`/`dashboard_analytic`) — no duplication, a removed widget is a removed edge (FR-001/003/004). Named trust-spine invariant: **workspace + share isolation of dashboard results and exports** (SC-005), plus **selection-never-references-a-deleted-node** (`SelectionModel.prune`, FR-011) and **CSV export round-trip fidelity** (FR-014). |
| II | Multi-tenancy — workspace isolation | **PASS** | Every dashboard read/write, widget resolution, selection resolution, and export is scoped to the caller's `workspace_id`; widget/selection ids from another workspace are rejected before resolution (FR-018, edge case "cross-workspace reference"). Invariant test asserts workspace-B never sees workspace-A dashboards or nodes (extends `apps/sync-server/src/api-tenant-scope.invariant.test.ts`). |
| III | Authorization — node/edge RBAC | **PASS** | All dashboard mutations authorized server-side via `PolicyService.assertCan('node:*')` + `created_by` ownership for layout/title edits; client role drives only UI affordances (FR-019). Shared dashboards intersect every widget's results with `ShareScope.forShare` so no viewer sees nodes the sharer/viewer cannot (FR-020). |
| IV | CRDT correctness | **PASS** | Concurrent layout/title edits converge via the existing LWW/observed-remove rules behind `@novaflow/crdt`; an unresolvable scalar (e.g. title) yields exactly one Conflict Card via `@novaflow/conflicts` with an owner + audit entry (FR-023, edge case "concurrent layout edits"). Clients never hand-author ops. |
| V | Temporal & append-only | **PASS** | Dashboard create/update/delete + widget add/remove append to `audit_log` (append-only, trigger-guarded — FR-022, SC-006). Dashboard node history is time-travellable via existing CRDT/temporal paths; no destructive overwrite. Export reads history-derived data, never mutates it. |
| VI | Idempotency & exactly-once | **PASS** | Clone carries `Idempotency-Key` via the existing `registerIdempotency` claim-first path → a retried clone produces exactly one new dashboard (FR-021, SC-006). Synchronous in-bound exports are pure reads (naturally idempotent); the cap error replaces any need for a v1 async job queue. |
| VII | Sandbox & egress safety | **PASS (no new surface)** | This epic runs no untrusted/third-party code and opens no new egress. PDF rendering uses an in-process deterministic adapter behind a port (no headless browser shell-out in v1); if a heavy render runtime is later adopted it must obey VII — flagged for that future adapter, not built here. |
| VIII | Privacy & E2EE | **PASS** | Reporting/export here is operational analytics, explicitly **distinct from GDPR/DSAR export** (FR-015). E2EE projects already disable server-side analytic features per the §6.4 matrix; a Dashboard over an E2EE project surfaces only what the matrix permits — no new personal-data egress path is introduced. |
| IX | API & error discipline | **PASS** | Every dashboard/analytics/export route returns the `{ data, meta }` envelope and machine-readable error codes; invalid input (bad widget kind, oversized export, missing source) returns a typed 4xx, never a 500 (FR-017/024/025, SC-007/008). UI renders a banner/boundary, never blank-screens (FR-024/026). |
| X | Clean / hexagonal architecture | **PASS** | Dashboard model, widget resolution, selection→scope mapping, and CSV/PDF serialization live in framework-agnostic `@novaflow/reporting` + `@novaflow/view-blocks`, reused by web and mobile; React/RN components are thin presentation (FR-007/027). PDF behind a `PdfRenderer` port; cross-module use goes through package exports, no back-edges. Strict TS + Zod/JSON-schema boundary validation. |

**Result**: No violations. Complexity Tracking is empty (see below). One forward-looking note recorded for
the future heavy PDF runtime under VII.

## Project Structure

### Documentation (this feature)

```text
specs/049-dashboards-reporting/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output — OpenAPI-ish JSON for /v1/dashboards*, /v1/analytics/*, export
└── tasks.md             # Phase 2 output (/speckit-tasks command — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
packages/
├── reporting/                                  # NEW package — dashboard model + export, framework-agnostic
│   ├── package.json
│   ├── tsconfig.json
│   ├── tsup.config.ts
│   └── src/
│       ├── index.ts                            # public exports
│       ├── dashboard.ts                         # Dashboard/Widget types, layout (x,y,w,h), ordered list, clone
│       ├── dashboard.unit.test.ts
│       ├── widget-resolution.ts                 # resolve widget → Saved View node / analytic descriptor + scope
│       ├── widget-resolution.unit.test.ts
│       ├── selection-scope.ts                   # map active SelectionModel → per-widget query scope ("applies?"/narrow)
│       ├── selection-scope.unit.test.ts
│       ├── csv.ts                               # RFC-4180 CSV serializer (escape comma/quote/newline)
│       ├── csv.unit.test.ts
│       ├── pdf-port.ts                           # PdfRenderer PORT + simple deterministic table/section adapter
│       ├── pdf-port.unit.test.ts
│       ├── export.ts                            # widget/dashboard → CSV|PDF artifact + size-cap enforcement
│       ├── export.unit.test.ts
│       ├── csv-roundtrip.invariant.test.ts       # FR-014 / SC-003: serialize→parse === original
│       └── export-cap.invariant.test.ts          # FR-017 / SC-008: oversized → typed error, never hang/500
│
├── view-blocks/                                # EXTENDED — reuse SelectionModel + block builders for widgets
│   └── src/
│       ├── selection.ts                          # EXISTING — reused as-is for cross-widget selection (FR-008/010/011)
│       ├── dashboard-layout.ts                   # NEW — grid layout helpers (place/move/resize, collision)
│       ├── dashboard-layout.unit.test.ts
│       ├── kanban.ts / table.ts / timeline.ts / calendar.ts   # EXISTING — reused by saved-view/board widgets
│       └── index.ts                              # EXTENDED exports
│
├── forecasting/                                # EXISTING — forecast/cycle-time surfaced via epic 048's @novaflow/analytics contract (not modified)
├── scheduling/                                 # EXISTING (cpm.ts) — composed by 049's CPM extension on the @novaflow/analytics contract
├── permissions/                                # EXISTING — PolicyService + ShareScope reused (FR-019/020)
├── audit/                                      # EXISTING — AuditService reused (FR-022)
├── conflicts/                                  # EXISTING — Conflict Card on layout/title conflict (FR-023)
└── api-client/                                 # EXTENDED — typed dashboard/analytics/export client methods + types
    └── src/
        ├── client.ts                            # EXTENDED: dashboards CRUD, addWidget, moveWidget, clone, export
        ├── dashboards.unit.test.ts              # NEW
        ├── types.ts                             # EXTENDED: Dashboard, Widget, ExportFormat, AnalyticDescriptor
        └── index.ts                             # EXTENDED exports

apps/sync-server/src/
├── routes.ts                                   # EXTENDED — register dashboard/analytics/export route groups
├── routes-dashboards.ts                        # NEW — /v1/dashboards (CRUD), widgets (add/remove/move), clone
├── routes-dashboards.integration.test.ts       # NEW
├── routes-analytics.ts                          # NEW — adds only /v1/analytics/cpm + /v1/analytics/board EXTENDING epic 048's @novaflow/analytics contract (forecast/cycle-time come from 048's /v1/analytics/summary, not re-implemented)
├── routes-analytics.integration.test.ts         # NEW
├── routes-export.ts                             # NEW — /v1/dashboards/:id/export, /v1/analytics/*/export (CSV|PDF)
├── routes-export.integration.test.ts            # NEW
├── dashboards-tenant-scope.invariant.test.ts    # NEW — SC-005 workspace isolation of dashboards/results/exports
├── dashboards-share-scope.invariant.test.ts     # NEW — SC-005 shared dashboard never leaks unviewable nodes
├── guards.ts / context.ts / idempotency.ts / errors.ts   # EXISTING — reused (principal, clone idempotency)
└── app.ts                                       # unchanged wiring path; routes registered through routes.ts

apps/web/src/
├── components/
│   ├── dashboard-canvas.tsx                     # NEW — grid canvas: add/remove/move/resize widgets, empty state
│   ├── dashboard-canvas.unit.test.tsx
│   ├── widget-frame.tsx                          # NEW — title bar, source-unavailable placeholder, per-widget export
│   ├── widget-saved-view.tsx                     # NEW — renders a Saved-View widget via view-blocks builders
│   ├── widget-forecast.tsx / widget-cycle-time.tsx / widget-cpm.tsx   # NEW — analytic widgets
│   ├── add-widget-dialog.tsx                     # NEW — pick Saved View or analytic
│   ├── insights-view.tsx                         # REPLACED/RETIRED by dashboard-canvas (fixed grid removed)
│   └── error-boundary.tsx                        # EXISTING — wraps widgets so one failure never blank-screens
├── hooks/
│   ├── use-dashboard.ts                          # NEW — TanStack Query load/save dashboard via api-client
│   └── use-dashboard-selection.ts               # NEW — Zustand SelectionModel state shared across widgets
└── store/                                        # EXTENDED — dashboard view state

apps/mobile/src/
└── selectors/
    └── dashboard.ts                              # NEW — read-only dashboard selectors over @novaflow/reporting
```

**Structure Decision**: Web-service + web-SPA + mobile over a shared package core (hexagonal, Principle X).
The one **new package is `packages/reporting`** — it owns the platform-agnostic dashboard model, widget
resolution, selection→scope mapping, and CSV/PDF serialization (incl. the `PdfRenderer` port), so web and
mobile share identical logic. `packages/view-blocks` is **extended** (grid layout helper) but its existing
`SelectionModel` and block builders are reused unchanged for cross-widget selection and saved-view rendering.
`packages/forecasting` and `packages/scheduling` already implement the analytic math (per 048), exposed
through epic 048's `@novaflow/analytics` contract, which this epic **consumes and extends** (adding CPM/board)
rather than re-wiring; they are **surfaced, not modified**, through new thin sync-server routes. `@novaflow/api-client` is extended with
typed dashboard/analytics/export methods. The sync-server adds three new route modules registered via the
existing `routes.ts`, reusing `guards.ts`, `idempotency.ts`, `PolicyService`, `ShareScope`, and
`AuditService`. The fixed `insights-view.tsx` is replaced by the composable canvas.

## Complexity Tracking

> No Constitution Check violations — this section is intentionally empty.

(Forward note, not a v1 deviation: a future heavy headless PDF runtime would be a third-party render
surface and must then satisfy Constitution VII — sandbox quotas + deny-by-default egress — and be added as
a new adapter behind the existing `PdfRenderer` port without touching routes.)
