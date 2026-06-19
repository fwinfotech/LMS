# Tasks: Analytics & Reporting

**Feature ID:** `027-analytics-reporting` · plan: `specs/027-analytics-reporting/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Build in layer
> order. Reflects what was ACTUALLY built (replica-routed raw-SQL read API + pure CSV export; no new
> Prisma models, no jobs, no frontend this slice).

## Phase 1 — Setup
- [x] T001 [setup] Create `apps/api/src/modules/analytics` with `AnalyticsModule` importing `AuthModule`
  (reuse `JwtAuthGuard`, `PolicyService`, `role` ordering, `CurrentUser`); no new dependencies.

## Phase 2 — Schema & data model
- [x] T010 [schema] No new Prisma models — confirm the reporting source tables exist and are
  tenant-keyed (`enrollment`, `course`, `lesson`, `lesson_completion`, `accounts`, `outbox_event`,
  `processed_message`). No migration; no TRUNCATE-list change.
- [x] T011 [test] Integration seed proves the read-models compute from real rows (courses, sections,
  lessons, enrollments, lesson completions, accounts) — `analytics.integration.test.ts`.

## Phase 3 — Domain (pure)
- [x] T020 [domain] `toCsv(columns, rows)` — dependency-free RFC-4180 serializer (quote on
  comma/quote/newline, double embedded quotes); pure, shared by service and controller — `domain/csv.ts`.
- [x] T021 [test] `domain/csv.test.ts` — header order, quoting/escaping, empty rows.

## Phase 4 — Application (use cases)
- [x] T030 [app] `AnalyticsService` read methods over the read replica (`getClient('replica')`):
  `enrollmentTrends(days)` (window clamped 1–365), `completionSummary` (per-course enrolled/completed/
  rate), `roleDistribution` (admin-only), `platformHealth` (super_admin-only, outbox/processed signals),
  `completionCsv`. Role gates (`assertStaff`, `assertAdmin`) and the instructor owner filter
  (`ownerScope`) live here, not in the controller.
- [x] T031 [test] Integration: `completionSummary` computes enrolled/completed/rate for an admin;
  enrollment-trend window honored — `analytics.integration.test.ts`.

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] All aggregations as parameterized raw SQL on the replica client (`$queryRawUnsafe`
  with bound `tenantId`/`window`/`owner`); `bigint` counts cast to `Number`; replica falls back to
  primary when unconfigured.
- [x] T041 [test] Integration against local Postgres exercises the SQL paths (skipped when no test DB)
  — `analytics.integration.test.ts`.

## Phase 6 — Presentation
- [x] T050 [api] `AnalyticsController` (`@Controller({ path: 'analytics', version: '1' })`,
  `@UseGuards(JwtAuthGuard)`, `@ApiTags('analytics')`): GET `enrollment-trends`, `completion`,
  `role-distribution`, `platform-health`, and `completion.csv` (sets `text/csv; charset=utf-8`).
- [x] T051 [test] Invariant/e2e coverage of the authz behavior on the service the controller delegates
  to — `analytics.invariant.test.ts`.

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Register `AnalyticsModule` in the API app; export `AnalyticsService`.

## Deferred (plan-only — not built this slice; tracked in plan Complexity Tracking)
- [ ] D1 Rollup/flush pipeline (`metric_rollup`, `analytics_event`, BullMQ `analytics-rollup` /
  `analytics-flush`, `@nestjs/schedule` ticks + missed-tick alarms).
- [ ] D2 Background large-export (`export_request` model, `analytics-export` queue, signed-URL artifact,
  ready-notification) — current export is synchronous CSV.
- [ ] D3 `cohort_definition` entity + user-defined cohort analysis.
- [ ] D4 Web/admin frontend (Overview, course analytics, platform-health, export UX).
- [ ] D5 Audit record on report/export generation (FR-014 intent).

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 OWNER-SCOPED: an instructor's analytics include only courses they own, never another
  owner's (`analytics.invariant.test.ts`).
- [x] INV-2 TENANT-ISOLATED: analytics never cross the organization boundary — an admin of another
  tenant sees an empty result (`analytics.invariant.test.ts`).
- [x] INV-3 ROLE-GATED: learners are denied all analytics; role distribution requires an org admin;
  platform-health requires a platform administrator (org admin is denied)
  (`analytics.invariant.test.ts`).
- [x] INV-4 INJECTION-SAFE: every aggregation binds tenant/window/owner as parameters — user input
  never alters the query shape.

## Run-3 note (2026-06-19)
- [x] enrollment-trends consumed by the admin Overview sparkline; completion report drives admin Reports.
