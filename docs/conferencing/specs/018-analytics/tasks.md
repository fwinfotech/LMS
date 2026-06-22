---
description: "Dependency-ordered, story-organized task list for feature 018 — Analytics & Reporting"
---

# Tasks: Analytics & Reporting — Derived Usage Read-Models, Vertical Reports & Audited Export

**Feature branch**: `018-analytics`
**Input**: Design documents in `D:\FWInfotech\VideoMeet\specs\018-analytics\`
**Prerequisites**: `plan.md`, `spec.md`, `research.md` (R1–R11), `data-model.md`, `contracts/` (7 files), `quickstart.md`

**Tests**: REQUIRED. Article XV (Tests Are Mandatory) is binding, and the spec ships measurable
success criteria SC-001..SC-012 each with a named verification (incl. negatives). Every
acceptance criterion has an explicit test task below.

**Organization**: Tasks are grouped by user story (priority order from spec.md). Backend lands
before the api-client regen, which lands before the frontend that consumes it.

## Format: `[ID] [P?] [Story] Description with absolute file path`

- **[P]**: parallelizable — different file, no dependency on an incomplete task in the same phase.
- **[Story]**: US1..US7 for user-story phases; Setup/Foundational/Polish carry no story label.
- Absolute Windows paths (this monorepo) are given for every task.

## Conventions captured from the codebase (do not rediscover)

- API DB-integration specs live in `apps/api/test/<feature>-*.spec.ts` with a shared
  `apps/api/test/analytics-helpers.ts` (the `attendance-helpers.ts` / `admin-helpers.ts` precedent).
- Admin pages are directories under `apps/admin/src/pages/<group>/` with co-located `*.test.tsx`.
- Admin i18n is a **single** `apps/admin/src/locales/en.ts` + `hi.ts` (NOT a per-file directory —
  the plan's `locales/en/*` note is superseded), validated by a per-feature
  `apps/admin/src/locales/analytics-i18n.test.ts` (the `attendance-i18n.test.ts` precedent).
- Admin frontend tests use the shared `apps/admin/src/test/{msw.ts,render.tsx,setup.ts}` harness;
  MSW handlers are generated from the OpenAPI contract via `openapi-msw` (Article XX).
- Reuse — never redefine — the live 009 `AuditRecorder` (`apps/api/src/audit/audit-recorder.service.ts`),
  the 001 RBAC stack (`@OrgScoped` + `@RequirePermission` + `TenantPrismaService`), the 013
  dependency-free PDF renderer pattern (`apps/api/src/attendance/attendance-pdf.ts`), and the
  standing `@nestjs/schedule` `@Cron` + `FOR UPDATE SKIP LOCKED` sweeper pattern.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: dependencies, env, scaffolding that every later phase needs. No business logic.

- [X] T001 [P] Add `recharts` to `D:\FWInfotech\VideoMeet\apps\admin\package.json` dependencies (R9 — SVG charting; React-19 compatible) and run `pnpm install` at repo root so the lockfile updates.
- [X] T002 [P] Add the two analytics env vars with safe defaults to `D:\FWInfotech\VideoMeet\apps\api\src\config\env.ts`: `ANALYTICS_REFRESH_SWEEP_ENABLED` (boolean, default `true`) and `ANALYTICS_MIN_COHORT_SIZE` (int, default `5`, min `1`) — validated in the existing env schema (R2/R5).
- [X] T003 [P] Document both new vars in `D:\FWInfotech\VideoMeet\apps\api\.env.example` (purpose + default), matching the existing `.env.example` style.
- [X] T004 [P] Add error codes `ANALYTICS_SCOPE_DENIED` (403) and `INVALID_DATE_RANGE` (409) to `D:\FWInfotech\VideoMeet\apps\api\src\common\error-codes.ts` (contracts/errors.md).
- [X] T005 Create the empty `AnalyticsModule` shell at `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics.module.ts` (imports `AuthModule`, `RbacModule`, `AuditModule`; provides `PRISMA` + `TenantPrismaService`) and register it in `D:\FWInfotech\VideoMeet\apps\api\src\app.module.ts` (the `AdminModule`/`AttendanceModule` sibling pattern, R10). No controllers/providers wired yet — they are added in their story phases.

**Checkpoint**: project compiles with the new (empty) module registered, env vars and error codes present.

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL — these block ALL user stories.** This phase delivers the shared substrate: the
three Prisma models + migration, the RBAC permission, the audit-action group, the metric-definition
map, the suppression engine, the fact writer, the refresh sweeper, and the shared read DTO/service.
Everything in Phase 3+ reads from these.

### Database & shared product-law (schema → migration → client)

- [X] T006 Add the three additive Prisma models to `D:\FWInfotech\VideoMeet\packages\database\prisma\schema.prisma` — `AnalyticsDailyFact`, `AnalyticsRefreshRun`, `AnalyticsExport` — exactly per `data-model.md` §1–§3 (all fields, `@@unique([organizationId, metricKey, bucketDate, dimensionKey, scopeKey])` idempotency key, the two `AnalyticsDailyFact` `@@index`es, the `AnalyticsRefreshRun` `@@index([status, startedAt])`, the `AnalyticsExport` `@@index([organizationId, createdAt(sort: Desc)])`). No content column on any model.
- [X] T007 Add the additive `Organization` back-relations `analyticsDailyFacts AnalyticsDailyFact[]` and `analyticsExports AnalyticsExport[]` to the `Organization` model in `D:\FWInfotech\VideoMeet\packages\database\prisma\schema.prisma` (data-model.md §4; `AnalyticsRefreshRun` is org-agnostic — no back-relation). Also add the `refreshRun`/`organization` relations on `AnalyticsDailyFact` and the `organization` relation on `AnalyticsExport`.
- [X] T008 Generate the additive migration `D:\FWInfotech\VideoMeet\packages\database\prisma\migrations\20260612120000_analytics\migration.sql` via `pnpm --filter @repo/database migrate:dev -- --name analytics` (DATABASE_URL set to the dev DB). Verify it is CREATE-TABLE/CREATE-INDEX only — no `ALTER` of any other feature's table (Article XVI). Then `pnpm --filter @repo/database generate`.
- [X] T009 [P] Add the `analytics:read` permission to `D:\FWInfotech\VideoMeet\packages\shared\src\rbac.ts`: include in `PERMISSIONS`, grant in `ROLE_PERMISSIONS` to OWNER, ADMIN, AUDITOR, HOST; do NOT add it to `MUTATING_PERMISSIONS` or `PRIVILEGED_PERMISSIONS` (read-only, Auditor invariant). Revenue reuses the existing `billing:read` (no new permission) (R4 / data-model §6).
- [X] T010 [P] Add the audit-action group to `D:\FWInfotech\VideoMeet\packages\shared\src\audit.ts`: `ANALYTICS_ACTIONS = ['analytics.exported', 'analytics.action_denied'] as const`, `type AnalyticsAction`, and add `AnalyticsAction` to the `AuditEventInput.action` union (data-model §6).
- [X] T011 Spread `...ANALYTICS_ACTIONS` into the `KNOWN_ACTIONS` allowlist in `D:\FWInfotech\VideoMeet\apps\api\src\audit\audit-recorder.service.ts` (else an in-tx audit write throws "Unknown audit action") (R10).

### Foundational tests for shared product-law (write FIRST, must FAIL before T006–T011 land)

- [X] T012 [P] Extend the RBAC matrix test `D:\FWInfotech\VideoMeet\packages\shared\src\rbac.test.ts` with the `analytics:read` per-role expectations (OWNER/ADMIN/AUDITOR/HOST hold it; it is non-mutating so the Auditor-read-only invariant holds; HOST holds it but is own-scoped by query) — proves SC-011's Auditor-read-only + role-grant rows.
- [X] T013 [P] Add an audit-catalog spec `D:\FWInfotech\VideoMeet\apps\api\test\analytics-audit-catalog.spec.ts` asserting `analytics.exported` and `analytics.action_denied` are in `KNOWN_ACTIONS` and that emitting either through the live `AuditRecorder` succeeds (no "Unknown audit action") and is hash-chained (the `attendance-audit-catalog.spec.ts` precedent).

### Metric definitions, suppression, fact writer, refresh sweeper (substrate)

- [X] T014 [P] Implement the metric-definition map `D:\FWInfotech\VideoMeet\apps\api\src\analytics\metric-definitions.ts` — `metricKey` → a pure source-query descriptor for every metric in research.md R3 (`meeting.held|scheduled|cancelled`, `user.active`, `session.durationSec`, `attendance.present|partial|absent`, `recording.count|durationSec`, `noShow.rate`, `inviteToJoin.rate`, `room.occupancy`, `legal.consultationCompletion`, `education.certificateIssuance`, `therapy.recurrence`, `fitness.retention`, `seat.granted|activeUsed`, `revenue.perActiveSeat`). Each descriptor `select`s ONLY metric/id/timestamp columns from the source models (no content column), marks `suppressible`, and names its cohort denominator (R3/R5; FR-002/FR-004).
- [X] T015 [P] Implement the pure suppression engine `D:\FWInfotech\VideoMeet\apps\api\src\analytics\suppression.ts` — `applySuppression()` replacing any suppressible value whose `cohortSize < k` with a `{ suppressed: true }` sentinel (no numeric value), inclusive boundary (`>= k` shown), default-deny on unknown cohort, plus the anti-differencing residual rule (when a parent total is shown and exactly one small child is suppressed, also suppress the complementary sibling(s)) (R5; FR-011..FR-014).
- [X] T016 [P] Implement the org-vertical resolver `D:\FWInfotech\VideoMeet\apps\api\src\analytics\org-vertical.resolver.ts` — resolve an org's active vertical from `MeetingTemplate.vertical` (predominant/active template), default `THERAPY` when unset (R8; reuses the existing `TemplateVertical` enum).
- [X] T017 [P] Implement the vertical report-set registry `D:\FWInfotech\VideoMeet\apps\api\src\analytics\vertical-report-set.registry.ts` — a pure in-code map vertical → ordered metricKeys + i18n label keys (THERAPY → noShow+recurrence; LEGAL → consultationCompletion; EDUCATION → attendance+certificateIssuance; FITNESS → retention) (R8; FR-007).
- [X] T018 Implement the fact writer `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics-fact.writer.ts` — `upsert` per `(organizationId, metricKey, bucketDate, dimensionKey, scopeKey)` (the idempotency key), writing `numerator/denominator/valueNumeric/cohortSize/suppressible/sourceHighWaterMark/refreshRunId/correlationId`. Buckets by the **org-timezone local calendar day** (R7). Depends on T014 (definitions), T006/T008 (model/migration).
- [X] T019 Implement the refresh sweeper `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics-refresh.sweeper.ts` — `@Cron(EVERY_10_MINUTES)` gated by `ANALYTICS_REFRESH_SWEEP_ENABLED`; a directly-invocable `refreshDue()` that claims changed `(org, day)` buckets with `FOR UPDATE SKIP LOCKED` since the last `AnalyticsRefreshRun.sourceHighWaterMark`, recomputes via the metric map (T014) and writes via the fact writer (T018), then writes an `AnalyticsRefreshRun` row (`startedAt/finishedAt/status/bucketsRefreshed/sourceHighWaterMark/triggeredBy/correlationId`). Uses the global `PRISMA` client (cross-table, like the retention sweepers). Server-decided; never HTTP-driven (R2; FR-018..FR-020).

### Shared read service + DTOs + audit event constructors

- [X] T020 [P] Implement the shared read/query DTOs in `D:\FWInfotech\VideoMeet\apps\api\src\analytics\dto\` — `UsageQueryDto` / range DTO (`preset` `@IsIn(last7|last30|last90)`, `from`/`to` `@Matches(/^\d{4}-\d{2}-\d{2}$/)`, cross-field `from <= to`), `AnalyticsReportDto` (the README envelope: `asOf`, `freshnessWindowSeconds`, `timezone`, `range`, `scope`, `vertical?`, `series[]`, `totals[]`; a suppressed point omits `value`), and `AnalyticsExportRequestDto`. All `@nestjs/swagger`-annotated with explicit `type:` (esbuild emits no decorator metadata) (contracts; Article XVII).
- [X] T021 [P] Implement the typed analytics audit-event constructors `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics-events.ts` — `analytics.exported` (actor, reportKind, scope, range, format, rowCount, correlationId) and `analytics.action_denied` (actor, attempted scope, reason, correlationId); facts only, never content/suppressed values (R10; FR-016).
- [X] T022 Implement the core read service `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics.service.ts` — range → org-tz day buckets → fact-table read (via `TenantPrismaService`, indexed by `(organizationId, scopeKey, metricKey, bucketDate)`), scope-filtered (org vs `host:<id>`), suppression-applied (T015), with `asOf` = latest `AnalyticsRefreshRun.SUCCEEDED.finishedAt` and `freshnessWindowSeconds=900`. Reads facts ONLY — never the hot operational tables (FR-005). Throws `INVALID_DATE_RANGE` (409) on `from > to`; default-denies an ambiguous scope. Depends on T018/T019/T020/T015.

### Foundational substrate tests (refresh idempotency + reconciliation harness)

- [X] T023 [P] Create the shared API test helper `D:\FWInfotech\VideoMeet\apps\api\test\analytics-helpers.ts` — seeders for representative source activity across 002/003/004/008/013/015 (meetings/occurrences/links, lobby arrivals, media sessions, recordings, attendance records/certificates, subscriptions/seat grants/invoices), an org/role/actor factory, and a `runRefresh()` wrapper that invokes `AnalyticsRefreshSweeper.refreshDue()` directly (server-decided; sweep disabled in tests) (the `attendance-helpers.ts` precedent).
- [X] T024 [US7] Add the refresh-idempotency + freshness spec `D:\FWInfotech\VideoMeet\apps\api\test\us7-refresh-idempotency.spec.ts` (this also de-risks every later story): running `refreshDue()` twice over the same source data yields identical fact rows (no double-count, via the `@@unique` upsert key); a read returns `asOf` = the last `AnalyticsRefreshRun.finishedAt` within 900s; reads hit `AnalyticsDailyFact` only (assert no hot-table query); a skipped tick is reconciled by the next run past the watermark (SC-009; US7-AS1..AS5).

**Checkpoint**: substrate is live — facts can be refreshed idempotently and read with freshness +
suppression. No user-facing endpoint exists yet; user stories can now proceed (mostly in parallel).

---

## Phase 3: User Story 1 — Org-wide core usage metrics (Priority: P1) 🎯 MVP

**Goal**: an Admin opens the analytics dashboard and sees the org-wide core usage metric set
(meeting count, active users, session duration, attendance, recording usage, room-occupancy)
over a chosen date range, tenant-scoped, content-free, with `asOf` freshness and an accessible
data-table per chart.

**Independent Test**: seed multi-room/multi-day activity in org A, refresh, `GET /orgs/A/analytics/usage`
as an Admin → core metrics reconcile with source records for the range; org B sees none; no content
field present; each chart has a data-table with the same numbers.

### Tests for User Story 1 (write FIRST, must FAIL before implementation) ⚠️

- [X] T025 [P] [US1] Add `D:\FWInfotech\VideoMeet\apps\api\test\us1-usage.spec.ts` covering US1-AS1 (core metrics for the range, `scope:"org"`), US1-AS3 (range change recomputes, org-tz buckets, incl. an empty range and a DST-boundary range → SC-002), US1-AS6 (`asOf` within 900s; reads from facts only) — using `analytics-helpers.ts`.
- [X] T026 [P] [US1] Add `D:\FWInfotech\VideoMeet\apps\api\test\analytics-reconciliation.spec.ts` proving SC-001: every core metric (`meeting.held`, `user.active`, `session.durationSec`, `attendance.*`, `recording.*`, `noShow.rate`, `inviteToJoin.rate`, `room.occupancy`) equals the source-record value for the same scope/range (e.g. `meeting.held` total == held-occurrence count).
- [X] T027 [P] [US1] Add `D:\FWInfotech\VideoMeet\apps\api\test\analytics-content-free.spec.ts` proving SC-006: no usage response field carries content; a crafted request for a content field returns no content (enforced at the data-access layer — the fact model has no content column).
- [X] T028 [P] [US1] Add `D:\FWInfotech\VideoMeet\apps\api\test\analytics-tenant-isolation.spec.ts` proving SC-010 on the usage surface (and re-used/extended by later stories): a foreign/non-member `:orgId` → 404; org A never sees org B's facts/metrics.

### Implementation for User Story 1

- [X] T029 [US1] Implement `D:\FWInfotech\VideoMeet\apps\api\src\analytics\usage.controller.ts` — `GET /orgs/:orgId/analytics/usage`, `@OrgScoped` + `@RequirePermission('analytics:read')`, returns `AnalyticsReportDto` for the org-wide core metric set (usage.md). A HOST hitting this org-wide surface → 403 `ANALYTICS_SCOPE_DENIED` recorded `analytics.action_denied`; foreign org → 404; bad range → 409 `INVALID_DATE_RANGE`. Wire controller + providers into `analytics.module.ts`.
- [X] T030 [US1] Extend `analytics.service.ts` (`D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics.service.ts`) with the org-wide usage assembly: full core metricKey set, `room.occupancy` per-room dimension ranking, `session.durationSec` sum+avg+p50, totals roll-up; empty range → all-empty `series`/`totals` (FR-002/FR-006).

**Checkpoint**: US1 fully functional and independently testable — the MVP read surface is live.

---

## Phase 4: User Story 2 — Practitioner own-scope productivity (Priority: P1)

**Goal**: a HOST sees only their own sessions/clients (session frequency, attendance, no-show rate,
vertical-emphasized recurrence/retention), enforced at the data-access layer (a crafted cross-scope
request is denied, not hidden).

**Independent Test**: as HOST H1, `GET /orgs/A/analytics/practitioner` → only H1's facts
(`scope:"host:H1"`); `?hostAccountId=H2` → 403 `ANALYTICS_SCOPE_DENIED`; the usage endpoint → 403;
H1's `attendance.present` reconciles with H1's 013 records.

### Tests for User Story 2 (write FIRST, must FAIL) ⚠️

- [X] T031 [P] [US2] Add `D:\FWInfotech\VideoMeet\apps\api\test\us2-practitioner-ownscope.spec.ts` covering US2-AS1 (own scope only), US2-AS2 (vertical-emphasized own metric present), US2-AS3 + SC-004 (negative/bypass: HOST → another `hostAccountId` and HOST → org-wide usage are both DENIED at the data-access layer, recorded `analytics.action_denied` — not merely hidden), US2-AS4 (reconciles with H1's own 013/002 records), US2-AS5 (content-free over own scope).

### Implementation for User Story 2

- [X] T032 [US2] Implement `D:\FWInfotech\VideoMeet\apps\api\src\analytics\practitioner.controller.ts` — `GET /orgs/:orgId/analytics/practitioner`, `@OrgScoped` + `@RequirePermission('analytics:read')`; HOST filtered to `scopeKey=host:<self>`; Owner/Admin/Auditor may pass `?hostAccountId`; a HOST naming another host or omitting it for org-wide → 403 `ANALYTICS_SCOPE_DENIED` (practitioner.md). Wire into the module.
- [X] T033 [US2] Add the own-scope assembly to `analytics.service.ts` (`D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics.service.ts`): own-scope metricKeys (own `meeting.held`, own `attendance.*`, own-caseload `noShow.rate`) plus the vertical-emphasized own metric (via the registry T017), with the own-scope filter enforced in the query (`Meeting.hostAccountId == self`) and default-deny on any other scope (FR-008/SC-004).

**Checkpoint**: US1 + US2 both independently functional; own-scope separation-of-duties proven.

---

## Phase 5: User Story 3 — Revenue per active seat (Priority: P1, billing-gated)

**Goal**: an Owner sees revenue per active seat, seat utilization, and trend — derived from billing
signals (015), aggregates only, gated to the billing-permitted role; a non-billing role sees nothing.

**Independent Test**: as OWNER, `GET /orgs/A/analytics/revenue` → `revenue.perActiveSeat`,
`seat.granted`, `seat.activeUsed`, `seat.utilizationRate`, reconciling with `Subscription`/`SeatGrant`/`Invoice`;
as HOST (no `billing:read`) → 403 `PERMISSION_DENIED`; org B's revenue never visible.

### Tests for User Story 3 (write FIRST, must FAIL) ⚠️

- [X] T034 [P] [US3] Add `D:\FWInfotech\VideoMeet\apps\api\test\us3-revenue-gating.spec.ts` covering US3-AS1/AS4 (aggregates only — no individual payment detail), US3-AS2 + SC-005 (reconciles with 015 subscription/seat/invoice records), US3-AS3 (billing-gated negative: HOST and any `analytics:read`-without-`billing:read` role → 403, recorded `analytics.action_denied`), US3-AS5 (org A never sees org B revenue).

### Implementation for User Story 3

- [X] T035 [US3] Implement `D:\FWInfotech\VideoMeet\apps\api\src\analytics\revenue.controller.ts` — `GET /orgs/:orgId/analytics/revenue`, `@OrgScoped` + `@RequirePermission('analytics:read')` AND `@RequirePermission('billing:read')` (both required; reuse the existing 015 read permission — no new permission). A role lacking `billing:read` → 403 `PERMISSION_DENIED`; record `analytics.action_denied` for the gated attempt (revenue.md). Wire into the module.
- [X] T036 [US3] Add the revenue assembly to `analytics.service.ts` (`D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics.service.ts`): `revenue.perActiveSeat` (= `Invoice.totalMinor` over the period ÷ `seat.activeUsed`), `seat.granted` (`Subscription.seats` + active `SeatGrant.seats`), `seat.activeUsed` (distinct `user.active`), `seat.utilizationRate`; aggregates only, suppression applied (org with `< k` active seats → suppressed) (FR-010/R3).

**Checkpoint**: US1–US3 independently functional; billing-gating separation-of-duties proven.

---

## Phase 6: User Story 4 — Date-range filter + audited export (Priority: P1)

**Goal**: a permitted viewer exports a report (CSV/PDF) for their scope/range; the artifact carries
the same content-free, suppression-applied aggregates as the dashboard; every export is audited
through the 009 trail and writes an `AnalyticsExport` row — no unaudited path.

**Independent Test**: as Admin, `POST /orgs/A/analytics/export {reportKind:USAGE, format:csv, preset:last30}`
→ CSV matching the dashboard; an `analytics.exported` event + an `AnalyticsExport` row exist; HOST
export `PRACTITIONER` → own-scope only; empty range → valid empty artifact (rowCount 0), still audited;
cross-org export → 404.

### Tests for User Story 4 (write FIRST, must FAIL) ⚠️

- [X] T037 [P] [US4] Add `D:\FWInfotech\VideoMeet\apps\api\test\us4-export-audit.spec.ts` covering US4-AS1 (export reflects the selected range), US4-AS2 (content-free, suppression-applied — same aggregates as the dashboard), US4-AS3 + SC-008 (an `analytics.exported` audit event is written to the 009 trail with actor/reportKind/scope/range/format/rowCount/correlationId AND an `AnalyticsExport` trail row — no unaudited path), US4-AS4 (HOST export is own-scope only; a non-billing role's export omits revenue), US4-AS5/SC-010 (no cross-org export → 404), plus the empty-range valid-empty artifact case and the 409 `INVALID_DATE_RANGE` case.
- [X] T038 [P] [US4] Add `D:\FWInfotech\VideoMeet\apps\api\test\analytics-csv.spec.ts` for the pure CSV serializer (metrics-as-rows; header-only on empty; a suppressed cell renders the suppressed sentinel, never a value) — the `attendance-csv.spec.ts` precedent.

### Implementation for User Story 4

- [X] T039 [P] [US4] Implement the pure CSV serializer `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics-csv.ts` — metric rows for a report; header-only valid-empty output; emits the suppressed sentinel (never the value) (R6).
- [X] T040 [P] [US4] Implement the PDF report renderer `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics-pdf.ts` — reuse the dependency-free server PDF approach from `apps\api\src\attendance\attendance-pdf.ts` for the analytics report layout; empty-state PDF on an empty range (R6).
- [X] T041 [US4] Implement the audited export service `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics-export.service.ts` — run the SAME scope-/tenant-scoped, suppression-applied computation as the matching read for the viewer's permitted scope/range (via `analytics.service.ts`), serialize to CSV (T039) or PDF (T040), write an `AnalyticsExport` row (reportKind/scope/vertical/range/format/rowCount/suppressedCellCount/actor/correlationId) AND emit `analytics.exported` through the live 009 `AuditRecorder` (T021) in the same flow — no unaudited path (R6/FR-015..FR-017).
- [X] T042 [US4] Implement `D:\FWInfotech\VideoMeet\apps\api\src\analytics\export.controller.ts` — `POST /orgs/:orgId/analytics/export`, `@OrgScoped` + `@RequirePermission('analytics:read')`; applies the per-`reportKind` scope rules (USAGE/VERTICAL/COMPLIANCE org-wide; PRACTITIONER own-scope; REVENUE additionally requires `billing:read`); returns the artifact bytes inline with `Content-Type` + `Content-Disposition` (artifact not persisted); cross-scope/cross-org/billing-gated violation → 403 `ANALYTICS_SCOPE_DENIED` recorded `analytics.action_denied`; foreign org → 404; bad range → 409 (export.md). Wire into the module.

**Checkpoint**: US1–US4 functional; the headline range-filter + audited-export compliance guarantee is proven.

---

## Phase 7: User Story 6 — Small-cohort suppression (Priority: P1)

**Goal**: every report and export suppresses aggregates over a cohort small enough to re-identify an
individual (`< k`), server-side (never serialized), default-deny, non-reconstructable by differencing.

> US6 is sequenced here (after the read + export surfaces exist) because suppression must be proven
> on the actual dashboard responses AND on exports. The suppression *engine* (T015) already exists
> in Foundational; this phase proves it end-to-end across every surface and hardens any gaps.

**Independent Test**: a metric over a single client → `{ suppressed: true }` with no `value` in the
raw JSON; a cohort `>= k` → value shown; export of a suppressed report carries the sentinel; a parent
total minus shown siblings cannot reconstruct a suppressed child.

### Tests for User Story 6 (write FIRST, must FAIL where engine gaps remain) ⚠️

- [X] T043 [P] [US6] Add the suppression-engine unit spec `D:\FWInfotech\VideoMeet\apps\api\src\analytics\suppression.spec.ts` — below/at/above-`k` boundary (inclusive at k), default-deny on unknown cohort, and the anti-differencing residual rule (US6-AS5) on the pure `applySuppression()`.
- [X] T044 [P] [US6] Add the end-to-end suppression spec `D:\FWInfotech\VideoMeet\apps\api\test\us6-suppression.spec.ts` proving SC-007 across surfaces: below-`k` → suppressed on the dashboard read (US6-AS1), at/above-`k` → shown (US6-AS2), payload-inspection (the suppressed value is NEVER present in the response/export payload — US6-AS3, server-side not UI), ambiguous-cohort default-deny (US6-AS4), differencing (US6-AS5), and suppression in exports (US6-AS1/AS3) — exercising usage + practitioner + export surfaces.

### Implementation for User Story 6

- [X] T045 [US6] Harden suppression wiring across `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics.service.ts` and `D:\FWInfotech\VideoMeet\apps\api\src\analytics\analytics-export.service.ts` so `applySuppression()` (T015) runs inside the metric computation for EVERY surface (usage/practitioner/revenue/vertical/compliance + export), records `suppressedCellCount` on the export trail, and the anti-differencing residual rule is applied to composed parent/child series (FR-011..FR-014/SC-007). Fix any gap surfaced by T043/T044.

**Checkpoint**: privacy guarantee proven on dashboards and exports; no suppressed value is serialized.

---

## Phase 8: User Story 5 — Vertical-specific report sets (Priority: P2)

**Goal**: the analytics surface presents the vertical-appropriate report set (therapy/legal/education/fitness)
over the shared facts, with vertical labels/emphasis; switching the vertical changes the set/labels, not
the data or history.

**Independent Test**: set org A's vertical via templates; `GET /orgs/A/analytics/vertical` → THERAPY
(no-show + recurrence) with therapy labels; `?vertical=EDUCATION` → attendance + certificate issuance
over the SAME facts; `education.certificateIssuance` reconciles with the 013 certificates; content-free + suppression apply.

### Tests for User Story 5 (write FIRST, must FAIL) ⚠️

- [X] T046 [P] [US5] Add `D:\FWInfotech\VideoMeet\apps\api\test\us5-vertical-sets.spec.ts` covering US5-AS1/AS2 (each vertical's report set), US5-AS3 + SC-003 (vertical-appropriate labels/emphasis over a SHARED model; switching `?vertical=` changes set/labels not facts/history), US5-AS4/SC-001 (e.g. `education.certificateIssuance` reconciles with 013 `Certificate`s), US5-AS5 (content-free + suppression on the vertical report). HOST sees its own-scope slice of the vertical set.
- [X] T047 [P] [US5] Add the registry unit spec `D:\FWInfotech\VideoMeet\apps\api\src\analytics\vertical-report-set.registry.spec.ts` — each vertical maps to the correct ordered metricKeys + label keys; the resolver (T016) defaults to THERAPY when unset (R8).

### Implementation for User Story 5

- [X] T048 [US5] Implement `D:\FWInfotech\VideoMeet\apps\api\src\analytics\vertical.controller.ts` — `GET /orgs/:orgId/analytics/vertical`, `@OrgScoped` + `@RequirePermission('analytics:read')`; resolves the active vertical (T016) or an `?vertical=` override (preview), assembles the registry-selected metricKeys (T017) over the shared facts; org-wide for Owner/Admin/Auditor, own-scope slice for HOST (vertical.md). Wire into the module.

**Checkpoint**: US1–US6 functional; niche-aware vertical reports proven over the shared substrate.

---

## Phase 9: Compliance summary (FR-009) + Auditor-read-only & default-deny matrix

**Goal**: the read-only org compliance roll-up endpoint (composes existing 009/012/013/014 signals
over a range; owns no posture/config), plus the cross-surface authorization-matrix coverage
(Auditor read-only, ambiguous-scope default-deny) that SC-011 requires.

> Not a numbered user story, but an owned FR (FR-009) + the SC-011 guarantee. Sequenced after the
> read surfaces exist so the matrix test can span all of them.

### Tests (write FIRST, must FAIL) ⚠️

- [X] T049 [P] Add `D:\FWInfotech\VideoMeet\apps\api\test\analytics-compliance-summary.spec.ts` proving FR-009/SC-001: the roll-up composes `consent.currentRate` (012), `attendance.completenessRate` + `certificate.issuanceRate` (013), `audit.coverage` (009), `retention.configuredClasses` (014) over a range, reconciles with those source signals, and does NOT re-compute posture or change config (it is a reporting view, distinct from 014's `/admin/compliance`); content-free + suppression apply.
- [X] T050 [P] Add `D:\FWInfotech\VideoMeet\apps\api\test\analytics-authorization-matrix.spec.ts` proving SC-011 across ALL analytics surfaces (usage/practitioner/revenue/vertical/compliance/export): Owner/Admin org-wide; HOST own-scope; revenue billing-gated; ambiguous scope → denied (default-deny, recorded `analytics.action_denied`); the read-only AUDITOR can read what it is permitted and can change nothing (no analytics mutation exists) — the `admin-authorization-matrix.spec.ts` precedent.

### Implementation

- [X] T051 Implement `D:\FWInfotech\VideoMeet\apps\api\src\analytics\compliance-summary.controller.ts` — `GET /orgs/:orgId/analytics/compliance-summary`, `@OrgScoped` + `@RequirePermission('analytics:read')`, org-wide; returns the read-only roll-up over derived facts that reference the 009/012/013/014 source signals (compliance-summary.md). Wire into the module.
- [X] T052 Add the compliance-summary fact derivations to `D:\FWInfotech\VideoMeet\apps\api\src\analytics\metric-definitions.ts` (and the refresh path) — `consent.currentRate`, `attendance.completenessRate`, `certificate.issuanceRate`, `audit.coverage`, `retention.configuredClasses` — read-only composition of existing signals, no posture recompute (FR-009).

**Checkpoint**: all six API surfaces live; authorization matrix + tenant isolation proven across every surface.

---

## Phase 10: Contract regeneration (gate between backend and frontend)

**⚠️ Backend endpoints (Phases 3–9) MUST all be merged before this phase; frontend (Phase 11+) MUST NOT start until this completes.**

- [X] T053 Emit the OpenAPI document and regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`. Confirm `D:\FWInfotech\VideoMeet\packages\api-client\src\schema.ts` (committed) now contains the six analytics paths (`/orgs/{orgId}/analytics/{usage,practitioner,revenue,vertical,compliance-summary,export}`) and the `AnalyticsReportDto` shape (Articles XI/XIX).

**Checkpoint**: the generated client carries the analytics contract; the admin SPA can consume it (and mock it via `openapi-msw`).

---

## Phase 11: Frontend — admin + practitioner dashboards (US1–US6 surfaces)

**Goal**: admin + practitioner analytics dashboards (recharts) with date-range filters, vertical-aware
report sets, export, an accessible data-table per chart, `asOf` freshness badge, and en/hi i18n — over
the generated `@repo/api-client` ONLY, with MSW contract mocks.

> All frontend tasks depend on T053 (generated client). Each page consumes the matching endpoint.

### Shared frontend infrastructure

- [X] T054 [P] Implement the analytics query hook `D:\FWInfotech\VideoMeet\apps\admin\src\hooks\use-analytics.ts` — TanStack Query v5 reads (usage/practitioner/revenue/vertical/compliance) + the export mutation, over the generated `@repo/api-client` only (no bespoke fetch; Article XIX).
- [X] T055 [P] Implement the `ChartWithTable` component `D:\FWInfotech\VideoMeet\apps\admin\src\components\analytics\chart-with-table.tsx` — a recharts chart (`aria-hidden` decoration) paired with an always-present accessible `<table>` rendering the identical numbers (the data table is the source of truth; status never color-only; WCAG 2.2 AA), plus the date-range filter control (keyboard-navigable) and the `asOf` freshness badge (R9/FR-024).
- [X] T056 [P] Add the analytics i18n keys (labels, metric names, suppressed/"not enough data" indicator, empty-range state, `asOf`/freshness, vertical labels, localized number/date via `Intl`) to `D:\FWInfotech\VideoMeet\apps\admin\src\locales\en.ts` and `D:\FWInfotech\VideoMeet\apps\admin\src\locales\hi.ts`.
- [X] T057 [P] Add the analytics MSW handlers (generated from the OpenAPI contract via `openapi-msw`) to `D:\FWInfotech\VideoMeet\apps\admin\src\test\msw.ts` for the six analytics endpoints, including suppressed-point and empty-range fixtures (Article XX).

### Pages (each [P] — different files; all depend on T054–T057)

- [X] T058 [P] [US1] Implement the org-wide usage dashboard `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\usage.tsx` (+ `index.tsx` route entry) — core metrics via `ChartWithTable`, date-range filter, `asOf` badge, export button.
- [X] T059 [P] [US2] Implement the practitioner own-scope dashboard `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\practitioner.tsx` — own-scope metrics reusing `ChartWithTable`; Owner/Admin host selector.
- [X] T060 [P] [US3] Implement the revenue dashboard `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\revenue.tsx` — billing-gated; the page/nav entry hidden/disabled for a non-`billing:read` role (UI hint only; the server is authoritative).
- [X] T061 [P] [US5] Implement the vertical report-set dashboard `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\vertical.tsx` — vertical-aware report set + labels, vertical override selector.
- [X] T062 [P] Implement the compliance-summary report page `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\compliance-summary.tsx` (FR-009) — read-only roll-up via `ChartWithTable`.
- [X] T063 Add the `/analytics/*` routes to `D:\FWInfotech\VideoMeet\apps\admin\src\app.tsx` and an "Analytics" nav entry in `D:\FWInfotech\VideoMeet\apps\admin\src\components\admin-shell.tsx` (revenue entry gated by `billing:read` in the UI).

### Frontend tests (co-located `*.test.tsx`, via the shared render+MSW harness)

- [X] T064 [P] [US1] Add `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\usage.test.tsx` — renders core metrics from mocked contract data; date-range filter refetches; each chart has a data-table with the same numbers; `asOf` badge present; empty-range state shown.
- [X] T065 [P] [US2] Add `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\practitioner.test.tsx` — own-scope view renders; a suppressed point shows the "not enough data" indicator (never a number).
- [X] T066 [P] [US3] Add `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\revenue.test.tsx` — revenue aggregates render for a billing-permitted role; the page is hidden/disabled for a non-billing role (UI gate).
- [X] T067 [P] [US5] Add `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\vertical.test.tsx` — the vertical-appropriate set/labels render; switching the vertical changes the set, not the data.
- [X] T068 [P] Add the export-flow test `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\export.test.tsx` (US4) — the export button triggers the mutation with the selected reportKind/format/range; a suppressed/empty report exports the sentinel/empty state (UI side).
- [X] T069 [P] Add the i18n coverage test `D:\FWInfotech\VideoMeet\apps\admin\src\locales\analytics-i18n.test.ts` — every analytics key exists in both `en.ts` and `hi.ts` (the `attendance-i18n.test.ts` precedent); proves SC-012 i18n parity.

**Checkpoint**: admin + practitioner dashboards consume the live contract (and mocks), accessible + i18n.

---

## Phase 12: Polish & Cross-Cutting Concerns

- [X] T070 [P] Add the accessibility assertion to the frontend specs (or a dedicated `D:\FWInfotech\VideoMeet\apps\admin\src\pages\analytics\a11y.test.tsx`) — every chart has its data-table equivalent, status not color-only, filters keyboard-navigable (WCAG 2.2 AA; SC-012).
- [X] T071 [P] Update `D:\FWInfotech\VideoMeet\CLAUDE.md` standing-decisions / module map if needed to mention the AnalyticsModule + the two new env vars (keep it terse).
- [X] T072 Run the quickstart validation in `D:\FWInfotech\VideoMeet\specs\018-analytics\quickstart.md` (US1–US7 scenarios end-to-end against the dev DB).
- [X] T073 Run the full quality gates from repo root and make them green: `pnpm -r typecheck && pnpm -r lint && pnpm -r build`, then (DATABASE_URL set) `pnpm -r --workspace-concurrency=1 test` (sequential package suites). Re-run `@repo/api` on a bare "Worker exited unexpectedly" crash (infra, not a failure).

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)** → no deps; start immediately.
- **Foundational (Phase 2)** → depends on Setup; **BLOCKS all user stories** (substrate: models,
  migration, RBAC/audit registration, metric map, suppression, fact writer, refresh sweeper, read service).
- **User stories (Phases 3–9)** → all depend on Foundational. US1 (Phase 3) is the MVP and is the
  natural first slice; US2/US3/US4/US5/US6 and the compliance/matrix phase can then proceed
  largely in parallel (they add their own controllers + `analytics.service.ts` assemblies + specs).
- **Contract regen (Phase 10)** → depends on ALL backend endpoints (Phases 3–9) being merged.
- **Frontend (Phase 11)** → depends on Phase 10 (generated client). Pages parallelize after the
  shared hook/component/i18n/MSW tasks.
- **Polish (Phase 12)** → after the desired stories + frontend are complete.

### User-story dependencies & independence

- **US1 (P1, Phase 3)**: after Foundational; no dependency on another story — the MVP.
- **US2 (P1, Phase 4)**: after Foundational; independent of US1 (own-scope assembly + controller).
- **US3 (P1, Phase 5)**: after Foundational; independent (revenue assembly + billing-gated controller).
- **US4 (P1, Phase 6)**: after Foundational; the export service runs the same computation as the read
  surfaces — it can be built against US1's usage read (the minimum) and extended as other reads land.
- **US6 (P1, Phase 7)**: the engine (T015) is Foundational; the end-to-end proof needs the read +
  export surfaces (US1 + US4) to exist.
- **US5 (P2, Phase 8)**: after Foundational; uses the registry/resolver (T016/T017) over shared facts.
- **US7 (P2)**: its substrate IS Foundational; its test (T024) lives in Phase 2 because idempotent
  refresh underpins every later read.

### Within each story

- Tests are written FIRST and must FAIL before the implementation in the same phase (Article XV).
- Models → fact writer/refresh → read service → controllers → frontend.
- Shared `analytics.service.ts` is extended per story (sequential edits to that one file across
  T022/T030/T033/T036 are NOT `[P]` with each other).

### Parallel opportunities

- Setup: T001–T004 are `[P]`.
- Foundational: T009/T010 (shared), T012/T013 (foundational tests), T014/T015/T016/T017 (pure
  modules), T020/T021 (DTOs/events), T023 (helpers) are `[P]` within their groups. T018→T019→T022
  are sequential (writer → sweeper → service).
- Each user story's test tasks are `[P]` (different spec files). Controllers across stories are `[P]`
  (different files); the shared-service assembly edits are not.
- Frontend: T054–T057 (`[P]` shared infra), then pages T058–T062 (`[P]`), then page tests T064–T069 (`[P]`).

---

## Parallel Example: User Story 1

```text
# Tests first (all different files → parallel):
T025  us1-usage.spec.ts
T026  analytics-reconciliation.spec.ts
T027  analytics-content-free.spec.ts
T028  analytics-tenant-isolation.spec.ts

# Then implementation (controller + the org-wide service assembly):
T029  usage.controller.ts
T030  analytics.service.ts (org-wide usage assembly)
```

---

## Implementation Strategy

### MVP first (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational (the substrate — CRITICAL).
2. Phase 3 US1 (org-wide usage).
3. **STOP & VALIDATE**: usage reconciles with source records, tenant-isolated, content-free,
   `asOf` fresh, accessible data-table — then a thin frontend slice (T053 regen + T054–T058) to demo.

### Incremental delivery

US1 (MVP) → US2 → US3 → US4 (export) → US6 (suppression proof) → US5 (vertical) → compliance/matrix
→ regen → frontend → polish. Each backend story is an independently testable increment; the frontend
lands after the contract regen.

---

## Coverage map — every acceptance criterion / success criterion has a test

| Success criterion | Verifying task(s) |
|---|---|
| SC-001 reconciliation (per metric) | T026, T031(own), T034(revenue), T046(vertical), T049(compliance) |
| SC-002 date-range / empty / DST | T025 |
| SC-003 vertical sets over shared model | T046, T047 |
| SC-004 practitioner own-scope (+ negative) | T031, T050 |
| SC-005 revenue billing-derived + gated (+ negative) | T034 |
| SC-006 content-free (+ crafted-field negative) | T027 (+ asserted in T025/T046/T049) |
| SC-007 suppression (below/at/above, payload, default-deny, differencing, exports) | T043, T044 |
| SC-008 audited export + scope-respecting + no unaudited path | T037, T013 |
| SC-009 refresh server-authoritative + idempotent + freshness + facts-only + recovery | T024 |
| SC-010 zero cross-org exposure (every surface) | T028, T050 (+ per-surface assertions) |
| SC-011 role-scoped default-deny + Auditor read-only | T012, T050 |
| SC-012 accessibility (WCAG 2.2 AA) + i18n | T064, T069, T070 |

---

## Notes

- `[P]` = different files, no incomplete-task dependency. The shared `analytics.service.ts` is the
  one hot file edited across stories — those edits are intentionally NOT `[P]` with each other.
- The refresh is server-decided: tests set `ANALYTICS_REFRESH_SWEEP_ENABLED=false` and call
  `refreshDue()` directly (the repo-wide sweeper testing convention) — never via HTTP (FR-018).
- DB-hitting tests require `$env:DATABASE_URL` set to the dev DB; run package suites sequentially
  (`--workspace-concurrency=1`) per the repo gate.
- This feature is purely additive (new read-models + new endpoints): no upstream port/stub seam to
  define and no earlier-feature stub to replace (plan.md "Deferred dependencies"). Predictive
  analytics stay V2 (documented, not built).
```