# Implementation Plan: Analytics & Reporting

**Feature ID:** `027-analytics-reporting`
**Inputs:** `speckit-prompts/027-analytics-reporting/plan.md` · spec: `specs/027-analytics-reporting/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). No new UI shipped this slice (the
  consuming web/admin surfaces are out of scope — see Complexity Tracking).
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`) with read-replica routing via
  `@repo/database` `getClient('replica')`, raw parameterized SQL (`$queryRawUnsafe` with bound params)
  for all aggregations, `@nestjs/swagger`; auth from `modules/auth` (`JwtAuthGuard`, `PolicyService`,
  `role` ordering, `CurrentUser`); errors from `@repo/shared-kernel` (`ForbiddenError`). No CSV library
  — a pure, dependency-free RFC-4180 serializer.
- **Storage:** PostgreSQL. **No new Prisma models** — reporting reads existing tables
  (`enrollment`, `course`, `lesson`, `lesson_completion`, `accounts`, `outbox_event`,
  `processed_message`). Heavy reads route to the **read replica** (`getClient('replica')`, falls back
  to the primary when unset). All SQL is parameterized (tenant/window/owner bound, never interpolated).
- **Testing:** Vitest — unit (pure CSV serializer), integration (raw-SQL aggregations against the test
  DB: completion summary, enrollment trend, role distribution), invariant (owner-scoping,
  tenant-isolation, role-gating, platform-health gate).
- **Target Platform:** api (read-only analytics endpoints). No worker jobs and no SPA shipped this slice.
- **Project Type:** Web application (SpecKit Option 2) within the monorepo; this feature touches only
  `apps/api`.
- **Performance Goals:** reporting reads off the transactional path (read replica) so they keep the
  transactional p95 within budget; dashboard reads target sub-second on seeded data. (The plan's
  ≤2s/≤3s/≤5-min-export/≤15-min-staleness targets apply to the rollup-backed design that was deferred.)
- **Constraints:** tenant isolation (IV) on every query (`tenant_id = $1`); resource-scoped
  instructor-own-course authz (V) via an owner filter; role-gating (staff for analytics, admin for role
  distribution, platform-admin for health); reporting strictly off the primary/request path (IX/VII);
  `/v1` versioned routes (X); no PII beyond viewer grant — aggregate counts only (VI).
- **Scale/Scope:** organizations up to ~100k enrollments; concurrent dashboard viewers per org in the
  low hundreds; figures computed live per request (no cache/rollup this slice).

## Constitution Check

- [x] Gate 1 (pre-research): no violations. IX/VII (replica-routed read-only reporting, off the request
  path), XIII (health view reads the async operational signals), IV (every query tenant-keyed), V
  (resource-scoped instructor-own-course + role gates), VI (aggregate-only, no PII), XII (thin
  controller → service → ports/`@repo/database`), XI (Swagger-tagged routes), XVII (strict TS, no `any`).
- [x] Gate 2 (post-design): re-checked. Deviations from the input plan (no rollup models, no export
  jobs, no cohort-definition entity, no frontend, synchronous CSV) recorded in Complexity Tracking; all
  are scope reductions, not constitution violations.

## Design notes

- **data-model.md:** No new persisted entities. Read-models only: `EnrollmentTrendPoint`,
  `CourseCompletion`, role-distribution map, platform-health map. A pure CSV value transform. Invariant:
  every aggregation query is filtered by `tenant_id`; instructor reads additionally filter by
  `course.owner_id`. The plan's `metric_rollup` / `analytics_event` / `export_request` /
  `cohort_definition` models were **deferred** (see Complexity Tracking).
- **contracts/:** `GET /v1/analytics/enrollment-trends?days=`, `GET /v1/analytics/completion`,
  `GET /v1/analytics/role-distribution`, `GET /v1/analytics/platform-health`,
  `GET /v1/analytics/completion.csv`. Typed error: **403** `ForbiddenError` for every authz failure
  (learner denied, instructor-not-owner scoped out, non-admin role distribution, non-platform-admin
  health). Swagger `@ApiTags('analytics')`.
- **application:** one `AnalyticsService` with read methods (`enrollmentTrends`, `completionSummary`,
  `roleDistribution`, `platformHealth`, `completionCsv`). Each validates role/scope before reading; the
  owner filter and role gates live in the service, not the controller.
- **infrastructure:** reads go through `getClient('replica')` from `@repo/database`; raw parameterized
  SQL; `bigint` counts cast to `Number`. No BullMQ queues, no `@nestjs/schedule` ticks, no Redis cache
  this slice.
- **presentation:** thin `AnalyticsController` (`@UseGuards(JwtAuthGuard)`); `@CurrentUser()` principal;
  CSV route sets `Content-Type: text/csv; charset=utf-8`. No `Idempotency-Key` (all routes are GET).
- **frontend:** none this slice (deferred; the admin/web Overview, course analytics, and health surfaces
  remain to be built over these endpoints).
- **observability:** the platform-health view itself surfaces the Art-XIII operational signals
  (outbox pending/failed/dead, processed-message totals). Request tracing/correlation inherited from the
  platform layer.
- **quickstart.md:** seed an org with courses/enrollments/completions, hit the four read endpoints as an
  admin and an instructor, and download the completion CSV.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| No `metric_rollup` / `analytics_event` / rollup+flush jobs | Live replica-routed aggregation meets the demo-scale need without new tables or schedulers | Pre-aggregation adds idempotent jobs, missed-tick alarms, and staleness handling — deferred until measured latency requires it |
| No `export_request` model / BullMQ export job / signed-URL artifact | CSV is generated synchronously from an in-scope query; report sizes are small here | Background export + notification is the plan's large-export path; deferred until exports outgrow the request budget |
| No `cohort_definition` entity | Completion is reported per-course (a course-cohort); no user-defined cohorts shipped | A first-class cohort builder is a larger surface; deferred |
| No frontend (web/admin Overview, course analytics, health views) | This slice ships the backend read API + export only | UI deferred to a follow-up; endpoints are contract-ready |
| Audit of report/export generation not written | Reads are non-mutating; generation is not yet treated as a sensitive audited action (spec FR-014 intent) | Tracked gap; add an `AuditRecord` on export when audit coupling is wired |
