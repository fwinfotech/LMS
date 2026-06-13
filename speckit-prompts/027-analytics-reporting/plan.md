Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build the `analytics` module: dashboards and reports (enrollment trends, completion, cohort analysis,
role distribution) served from a read replica via raw SQL, an analytics-event flush job plus scheduled
rollups, background CSV/export jobs, and an admin platform-health view fed by the Article-XIII
operational signals. Instructor course analytics + admin Overview/Reports surfaces.

Constitution Check (Gate 1 — pre-Phase 0): IX persistence (raw SQL + read replica for reporting, no
heavy reads on the primary), VII reliable async (flush/rollup/export jobs idempotent, retry-safe, DLQ,
missed-tick alarms; reporting off the request path), XIII observability (the operational signals power
the platform-health view), IV tenant isolation (every query and rollup keyed by tenant), V/VI security
& privacy (resource-scoped instructor-own-course authz; no PII beyond the viewer's grant; aggregate by
default), XII clean/hexagonal, XI contract-first, XVII strict TS. Re-run the same check at Gate 2 after
Phase 1.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); React 19 (web/admin) for the analytics
  surfaces.
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg) with read-replica routing, raw SQL for
  reporting/aggregation, Redis (cache + rate-limit), BullMQ + transactional outbox + @nestjs/schedule
  (flush/rollup/export jobs), @nestjs/swagger; OpenTelemetry/Pino/Sentry for the health signals; web/
  admin: TanStack Query v5, React Router v7, @repo/api-client, @repo/ui-web, @repo/design-tokens.
- Storage: PostgreSQL — Prisma models for `metric_rollup`, `analytics_event` (flush buffer),
  `export_request`, `cohort_definition`; raw SQL (parameterized) on the read replica for all reporting
  aggregations and trend queries; rollups written on the primary by the rollup job.
- Testing: Vitest — unit (metric calculators, cohort grouping, authz scoping), integration (raw-SQL
  reporting queries against the test DB + replica routing, rollup/flush/export job handlers, export
  file contents), contract (OpenAPI + regenerated @repo/api-client), async (flush/rollup idempotency,
  export retry/DLQ, missed-tick), load (dashboard p95 + transactional non-interference).
- Target Platform: api (read endpoints) + worker (analytics-ingestion / scheduler modes for flush,
  rollup, export); web + admin SPAs.
- Project Type: Web application (SpecKit Option 2: backend + frontend), within the 4-app monorepo
  extension (apps/api, apps/worker, apps/web, apps/admin; no apps/mobile in this feature).
- Performance Goals: dashboard p95 < 3s (overview p95 < 2s up to 100k enrollments); large exports ready
  p95 < 5 min; rollup staleness <= 15 min; health view refresh <= 60s; reporting load keeps
  transactional p95 within 5%.
- Constraints: tenant isolation (IV) on every query/rollup/export; resource-scoped instructor-own-
  course authz (V); no PII beyond viewer grant, aggregate-by-default (VI); reporting strictly off the
  primary/request path (IX, VII); pagination + filter/sort + /v1 (X); report/export generation written
  as an audit action (II/IX).
- Scale/Scope: organizations up to ~100k enrollments; analytics events at write volume of the platform;
  daily/hourly rollups; concurrent dashboard viewers per org in the low hundreds.

Design notes:
- data-model.md: entities/VOs — `MetricRollup` (tenant, scope: org|course|cohort, period, measures),
  `AnalyticsEvent` (append-style flush buffer), `ExportRequest` (status queued|ready|failed, filters,
  artifact ref), `CohortDefinition`; VOs `DateRange`, `MetricWindow`, `PercentageScore` (reuse from
  shared-kernel/016). Invariants: every row carries `tenant_id`; rollups are recomputable and
  idempotent per (tenant, scope, period). Prisma models; composite indexes on (tenant_id, scope_id,
  period); migrations + replica-read hints. No new safety invariant added; consumes existing ones.
- contracts/: REST routes — `GET /v1/analytics/overview`, `GET /v1/analytics/courses/:courseId`,
  `GET /v1/analytics/cohorts`, `POST /v1/analytics/exports`, `GET /v1/analytics/exports/:id`,
  `GET /v1/analytics/health` — all in OpenAPI 3.1; standard pagination/filter/sort + date-range params;
  typed errors (403 unauthorized-resource, 409 export-not-ready, 422 invalid-filter); regenerate
  @repo/api-client.
- application: queries `GetOrgOverview`, `GetCourseAnalytics`, `GetCohortAnalysis`, `GetPlatformHealth`;
  commands `RequestExport`, `FlushAnalyticsEvents`, `RecomputeRollups`. Use cases validate scope/authz,
  read through a `ReportingQueryPort` (replica), never touch HTTP/SQL directly; export enqueues a job.
- infrastructure: Prisma + raw-SQL repositories implementing `ReportingQueryPort` (read replica) and
  `RollupRepository` (primary); BullMQ queues `analytics-flush`, `analytics-rollup`, `analytics-export`
  with idempotency keys, retry/backoff, DLQ; @nestjs/schedule ticks with missed-tick alarms; Redis
  cache for hot dashboard responses (explicit TTL, tenant-namespaced keys, invalidate on rollup write);
  export artifacts stored via the media object-storage port (signed download URL), never proxied.
- presentation: thin controllers; DTOs; tenant-scope guard + policy/ability guard (instructor-own-
  course, admin-org); Idempotency-Key on `POST /exports`; no PII in error payloads or logs.
- frontend: apps/web instructor Analytics (per-course enrollment/completion/at-risk) and apps/admin
  Overview/Reports + Platform-health views via TanStack Query over @repo/api-client; charts/stat tiles
  from @repo/ui-web + @repo/design-tokens; date-range/cohort filters; export-request + ready-state UX;
  i18n + timezone-correct + INR-aware number formatting; a11y (charts with accessible summaries,
  reduced-motion).
- observability: spans for reporting queries (tag replica vs primary), rollup/flush/export job spans;
  log fields tenant_id, report, filters-hash, correlation id; SLO signals — dashboard latency, rollup
  staleness, export queue depth + duration, flush lag; the health view reads job success/failure,
  cache hit-rate, search-indexing lag, request latency from the Art-XIII operational signals.
- quickstart.md: seed a demo org, flush + roll up activity, open the overview, run a course-analytics
  view, request an export and download it, and open the platform-health view end-to-end.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per
references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI),
clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the
tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check
at both gates.
