# Research: Analytics & Reporting

**Feature ID:** `027-analytics-reporting`

> Key decisions and the alternatives weighed. Brief; grounds the as-built slice.

## D1 — Live replica-routed raw SQL vs pre-aggregated rollups
- **Decision:** compute every figure live with parameterized raw SQL on the read replica
  (`getClient('replica')`, falling back to the primary when no replica is configured).
- **Why:** meets the demo/100k-scale read need without new tables, schedulers, or staleness handling,
  while still keeping heavy reads off the transactional path (Art. IX/VII).
- **Alternatives rejected:** the input plan's `metric_rollup` + `analytics_event` flush + scheduled
  rollup jobs — deferred until measured latency requires pre-aggregation (tracked as task D1). Running
  reporting on the primary — rejected: would contend with transactional work.

## D2 — Synchronous CSV vs background export with notification
- **Decision:** export the completion report synchronously as a CSV streamed from the same in-scope
  query, using a pure RFC-4180 serializer shared by the service and the controller.
- **Why:** report sizes here are small (per-org course list); a synchronous file matches the on-screen
  figures with zero extra moving parts and is trivially testable as a pure function.
- **Alternatives rejected:** the plan's `export_request` model + BullMQ `analytics-export` queue +
  object-storage artifact + signed URL + ready-notification — deferred (task D2) until exports outgrow
  the request budget. A CSV library — rejected: a ~12-line dependency-free serializer covers the need.

## D3 — Course as the cohort vs a first-class cohort entity
- **Decision:** report completion per course (a course-cohort) — enrolled vs distinct completers.
- **Why:** delivers the cohort-completion outcome (FR-004) without a cohort builder surface.
- **Alternatives rejected:** the plan's `cohort_definition` entity + user-defined grouping — deferred
  (task D3).

## D4 — Authorization model
- **Decision:** gate in the service: `assertStaff` (≥ instructor) for analytics, `assertAdmin`
  (`PolicyService.canManageMembers`) for role distribution, and a hard `super_admin` check for
  platform-health. Instructors are **scoped** (not errored) to their own courses via an
  `owner_id = $n` filter, so cross-owner data is structurally excluded.
- **Why:** resource-scoped authorization in the application layer (Art. V); keeps the controller thin.
- **Alternatives rejected:** controller-level role decorators only — rejected: scoping (owner filter)
  is data-shaping, not a binary guard, so it belongs in the query path.

## D5 — Platform-health source
- **Decision:** read the Art-XIII async-backbone signals directly — `outbox_event` by status
  (pending/failed/dead) and `processed_message` totals — as a global, super-admin-only view.
- **Why:** these are the operational truth for background-work health and require no new instrumentation.
- **Alternatives rejected:** a separate metrics store / external APM query — deferred; the outbox and
  processed-message tables already encode throughput and failure backlog.

## D6 — Injection safety with `$queryRawUnsafe`
- **Decision:** use `$queryRawUnsafe` for query *composition* (owner-filter clause), but bind every
  user/derived value (tenant, window, owner id) as a positional parameter.
- **Why:** lets the owner-scope clause be conditional while keeping all values parameterized — the
  query shape never depends on user input.
- **Alternatives rejected:** string-interpolating values — rejected (injection); `$queryRaw` tagged
  templates only — awkward for the conditional owner clause.
