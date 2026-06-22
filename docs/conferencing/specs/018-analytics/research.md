# Research: Analytics & Reporting (feature 018)

Phase 0 of the plan. Resolves every `/speckit.clarify` focus item and every technical
unknown the spec left to the plan. Each entry: **Decision · Rationale · Alternatives**.
The spec (`spec.md` §Clarifications C1–C7, §Assumptions) already fixed the *behaviour*;
this file fixes the *implementation choice* (thresholds, intervals, storage shapes,
queries, libraries) on the existing VideoMeet scaffold.

Standing decisions (general + feature-specific) and the constitution (Articles I–XX) are
binding inputs; the codebase as built (009 `AuditPort`/`AuditRecorder`, 013
`AttendanceRecord`/`Certificate`/`AttendanceExport`, 002 `Meeting`/`MeetingOccurrence`/
`JoinLink`, 003 `LobbyArrival`, 004 `MediaSession`/`ParticipantMediaState`, 008
`Recording`, 012 `ConsentRecord`, 014 retention/compliance, 015 `Subscription`/
`SeatGrant`/`Invoice`, 011 `MeetingTemplate.vertical`, the fixed six-role matrix in
`@repo/shared/rbac`) is the second binding input.

---

## R1 — Storage approach: read-models, refreshed how, materialized views vs. tables (C1)

**Decision.** Build the analytics substrate as **regular Postgres tables** (`AnalyticsDailyFact`
per-day-bucket rollups + `AnalyticsRefreshRun` run-ledger), populated by a
**server-authoritative idempotent refresh job** (a `@nestjs/schedule` `@Cron` sweeper, the
exact pattern of `RecordingRetentionSweeper`/`ChatRetentionSweeper`), **not** Postgres
`MATERIALIZED VIEW` objects. The job recomputes the affected day buckets with an
**`upsert`-per-(org, metricKey, day, dimension)** so a re-run produces the same rows
(idempotent, no double-counting). Reports read **only** these fact tables, never the hot
operational tables.

**Rationale.** The standing decision says "Build Postgres read models / MATERIALIZED VIEWS …
refreshed on a server-authoritative schedule (Article X, idempotent)" — "read models" and
"materialized views" are offered as alternatives for the *same* idea (pre-computed
aggregates). Plain tables refreshed by an idempotent `@Cron` job are the **better fit for
this scaffold** because:
- Prisma 7 is the schema source of truth and `prisma/migrations` is authoritative (Article
  XVI); a `MATERIALIZED VIEW` is non-declarative SQL that would live in
  `prisma/migrations-extra/` and be invisible to the Prisma client (no typed read), forcing
  raw SQL for every report — friction the codebase otherwise avoids.
- `REFRESH MATERIALIZED VIEW` is **all-or-nothing** and cannot do per-org incremental,
  bounded-batch, recoverable refresh; the established Article-X pattern here is a `@Cron`
  sweeper with `FOR UPDATE SKIP LOCKED` claiming + a guarded upsert, which gives exactly the
  idempotency/recoverability the spec demands (FR-018/FR-020) and matches every other
  scheduled job in the repo.
- Tenant scoping is enforced at the data-access layer via `TenantPrismaService` over Prisma
  models (Article VII); a typed `AnalyticsDailyFact` model participates in that boundary, a
  view does not.

**Alternatives considered.**
- *Postgres `MATERIALIZED VIEW` (+ `REFRESH … CONCURRENTLY`)* — rejected: non-declarative,
  not in the Prisma client, all-or-nothing refresh, no per-org incremental recovery, breaks
  the "reports read typed models" convention.
- *Query hot tables on every request (no read-model)* — rejected by the spec/standing
  decision (loads the live operational path; FR-005). Out.
- *External warehouse / BI / ETL pipeline* — rejected by spec Out-of-Scope + residency
  (Article IV); derived data stays in-region in the operational store.

---

## R2 — Refresh cadence, server-authority, idempotency, freshness window (C1; FR-018..FR-020)

**Decision.** A single `AnalyticsRefreshSweeper` runs on `@Cron(CronExpression.EVERY_10_MINUTES)`
gated by `ANALYTICS_REFRESH_SWEEP_ENABLED` (default `true`; tests set it `false` and call
`refreshDue()` directly — the repo-wide sweeper testing convention). Each run:
1. claims orgs/day-buckets whose source rows changed since the last successful run
   (watermark = `AnalyticsRefreshRun.sourceHighWaterMark`, an updated-at cursor) with
   `FOR UPDATE SKIP LOCKED` so overlapping ticks never double-handle a bucket;
2. recomputes each affected `(org, day)` from the source tables and **`upsert`s** the fact
   rows (the exactly-once primitive: a re-run overwrites identical values → same model);
3. writes an `AnalyticsRefreshRun` row (`startedAt`, `finishedAt`, `status`, `bucketsRefreshed`,
   `sourceHighWaterMark`, `correlationId`) — this row is the **"as of" freshness source**.

The **documented freshness window is 15 minutes** (a 10-minute cadence + a one-tick safety
margin); every dashboard/report response carries `asOf` = the latest successful
`AnalyticsRefreshRun.finishedAt` and `freshnessWindowSeconds: 900`. A missed/failed tick is
recoverable: the next run re-claims any bucket past its watermark and reconciles (FR-020).

**Rationale.** Article X requires server-decided, idempotent, bucketed-by-due-time,
health-monitored firing; this mirrors the eight existing sweepers exactly (same `@Cron` +
env-gate + directly-invocable method + `SKIP LOCKED` claim + guarded write + heartbeat log).
Day-bucket upsert keying makes re-runs idempotent by construction (SC-009). The run-ledger
makes "as of" a stored fact (never the client clock) and makes a missed tick observable
(heartbeat → the missed-tick P0 alarm hook). 10 min is the smallest cadence that keeps
analytics "near-real-time" without loading the source tables on a tight loop; the spec fixes
*behaviour* and lets the plan pick the interval (C1/Assumptions).

**Alternatives considered.** Every-minute (rejected: needless source-table load for
near-real-time analytics); on-read lazy recompute (rejected: not server-authoritative, loads
hot path, no bounded freshness); BullMQ durable jobs (deferred per standing scheduler
decision — `@nestjs/schedule` + `SKIP LOCKED` is the current tier; BullMQ "when scale
demands").

---

## R3 — Exact metric definitions: meeting count, active user, no-show, active seat, completion (C2)

**Decision.** Each core/vertical metric maps to a precise query over existing models, stored
as a `metricKey` on `AnalyticsDailyFact`. All counts are bucketed by the **org timezone day**
(R7). Definitions (the spec C2 wording, made query-exact):

| metricKey | Definition (source model) |
|---|---|
| `meeting.held` / `meeting.scheduled` / `meeting.cancelled` | `MeetingOccurrence` count by `status` (held = has `endedAt`; scheduled/cancelled by `status`) in the range; meeting-level fall-back for instant meetings (`Meeting.status`). |
| `user.active` | distinct identity (`accountId` ∪ `guestIdentityId`) with a `ParticipantMediaState` join **or** a `Meeting.hostAccountId` hosted-meeting in the range. The "active window" = the selected range itself (no separate rolling window in MVP). |
| `session.durationSec` (sum/avg/p50) | `MediaSession` active span = `endedAt − startedAt` (null `endedAt` = still-live → excluded from completed-duration; counted under live). |
| `attendance.present` / `partial` / `absent` | `AttendanceRecord` count by **effective** verdict (`overrideVerdict ?? derivedVerdict`) in the range. |
| `recording.count` / `recording.durationSec` | `Recording` with `status=FINALIZED` (count) + summed segment duration in the range. |
| `noShow.rate` | invited-but-absent ÷ invited. Invited = `LobbyArrival` distinct identities with `inviteStatus != UNKNOWN` for the occurrence **or** issued `JoinLink` recipients; absent = no admitted `LobbyArrival` / `AttendanceRecord.derivedVerdict=ABSENT`. |
| `inviteToJoin.rate` | admitted joins (`LobbyArrival.state=ADMITTED` / distinct `ParticipantMediaState`) ÷ issued `JoinLink`s (or invited arrivals) in the range. |
| `room.occupancy` | per time-bucket concurrency / busy-minutes derived from `MediaSession` start/end overlap; per-room ranking by session count + summed duration (`MediaSession.roomName` / `meetingId`). |
| `legal.consultationCompletion` | `AttendanceRecord` effective verdict `PRESENT` ÷ scheduled occurrences (host-present completion). |
| `education.certificateIssuance` | `Certificate` with `status=ISSUED` ÷ eligible (PRESENT `AttendanceRecord`s) in the range. |
| `therapy.recurrence` / `fitness.retention` | distinct clients/attendees with ≥2 attended sessions over the period ÷ distinct clients with ≥1 (return rate). |
| `seat.granted` / `seat.activeUsed` | `Subscription.seats` + active `SeatGrant.seats` (granted) vs. distinct `user.active` (used). |
| `revenue.perActiveSeat` | issued `Invoice.totalMinor` (subscription/seat revenue) for the period ÷ `seat.activeUsed`. |

Every definition reads an **existing column**, so each reconciles with its source by
construction (SC-001). No definition selects a content column.

**Rationale.** C2 + the feature-specific standing decision fix these definitions verbatim; we
bound each to the model that already produces the signal (confirmed present in
`schema.prisma`). The "active window = the range" choice keeps MVP simple and reconcilable
(the plan/operations can later parameterize a separate rolling window — Assumptions). Using
the **effective** attendance verdict (`overrideVerdict ?? derivedVerdict`) matches 013's
authoritative verdict so analytics never diverge from the attendance report.

**Alternatives considered.** A separate fixed "active = last 30 days" window decoupled from
the filter (rejected for MVP: a second, surprising parameter; range-as-window is exactly what
a date-filtered dashboard means). Raw-verdict-only no-show (rejected: would ignore host
overrides and break reconciliation with the 013 report).

---

## R4 — Role-scoped visibility, billing-gating, Auditor read-only, default-deny (C3; FR-021..FR-023)

**Decision.** Reuse the **fixed six-role matrix** (`@repo/shared/rbac`) — no new role, no new
permission model. Add **one read permission** to the catalog (the 014/015 read-permission
precedent): `analytics:read` (Owner/Admin/Auditor/HOST). `analytics:read:own` is **not** a
separate permission; own-scope for HOST is a **query-level filter** at the data-access layer
(the established `meeting:read`/`attendance:read` HOST own-scope precedent — HOST holds
`analytics:read` and the service filters by `Meeting.hostAccountId`). The **revenue** report is
**billing-gated** by reusing the existing `billing:read` permission (Owner/Admin/Auditor hold
it; HOST does not) — so the revenue *figures* are shown to the **billing-permitted** roles
(Owner/Admin/Auditor) and denied to a HOST. Default-deny: an ambiguous
scope or a crafted cross-scope/cross-role request is **denied at the service layer** (403),
not merely hidden; the Auditor holds only the read permissions (never any mutating one — it
appears in no `MUTATING_PERMISSIONS` set), so it is read-only by construction.

Concretely the additions to `ROLE_PERMISSIONS`:
- `analytics:read` → OWNER, ADMIN, AUDITOR, **HOST** (HOST is own-scoped in the query).
- revenue uses `billing:read` (already OWNER/ADMIN/AUDITOR) — **no** new permission; the
  revenue endpoint additionally requires `billing:read`. (Per C3 the headline gate is the
  billing-permitted role; the Auditor's `billing:read` keeps it read-only-visible, matching
  how the Auditor already sees billing reads.)

**Rationale.** C3 + Article VI (least privilege, separation of duties, Auditor strictly
read-only, default-deny) + the standing decision ("admin org-wide; practitioner own-scope").
The six-role model is fixed (FR-023), so scope is a permission/query rule, exactly like 013's
HOST own-scope `attendance:read`. Reusing `billing:read` for revenue avoids inventing a
parallel gate and inherits the existing matrix tests. Enforcing own-scope in the **query**
(not a guard) is what makes the SC-004 negative test meaningful.

**Alternatives considered.** A new `analytics:read:org` vs `analytics:read:own` permission
pair (rejected: own-scope is a data filter, not a capability — the repo never models scope as
a permission; HOST/Owner share the read permission and differ by query). A seventh "analyst"
role (rejected: FR-023/Article VI — the matrix is fixed). A brand-new `revenue:read`
permission (rejected: billing visibility is already `billing:read`; reuse keeps SoD coherent).

---

## R5 — Small-cohort suppression: threshold, server-side, default-deny, anti-differencing (C4; FR-011..FR-014)

**Decision.** A **minimum cohort size `k = 5`** (platform default; env-overridable via
`ANALYTICS_MIN_COHORT_SIZE`, ≥ 1). Any aggregate whose underlying **distinct-individual
cohort** is `< k` is **suppressed**: the metric value is replaced server-side with a
`{ suppressed: true }` sentinel and **the numeric value is never serialized** into the DTO or
export. Boundary rule (single, documented): cohort `< k` → suppressed; cohort `>= k` → shown
(inclusive at k). Default-deny: when the cohort size is unknown/ambiguous for a metric, the
metric is suppressed. **Anti-differencing**: when a parent total is shown and exactly one
child sub-cohort is suppressed for being small, the **complementary** sibling(s) whose
disclosure would let the viewer reconstruct the suppressed value are **also** suppressed
(suppress-the-residual rule), so `total − shown_children` cannot recover a suppressed child.
Suppression is computed in a pure `applySuppression()` step **inside** the metric
computation, applied identically to the dashboard DTO and the export artifact.

The cohort denominator is metric-specific and stored on the fact row as `cohortSize` (distinct
individuals contributing): e.g. no-show rate's cohort = distinct invited clients;
recurrence's cohort = distinct clients. Org-total counts (meetings, recordings) are **not**
individual-cohort metrics (their cohort is the org) and are not suppressed; only
**per-individual-derivable** aggregates (rates/breakdowns over people) carry a cohort and are
suppressible.

**Rationale.** C4 + Article IV (DPDP, data-principal protection) + Article IX (data
minimization) + Article VI default-deny. `k = 5` is the standard small-cell-suppression
threshold in disclosure-control practice and is conservative for therapy/legal/health cohorts;
making it an env parameter satisfies "threshold is a plan/operational parameter, rule is
fixed" (Assumptions). Server-side replacement (sentinel, never the number) is what makes the
SC-007 payload-inspection test pass. The suppress-the-residual rule is the documented,
testable answer to the differencing edge case (US6-AS5).

**Alternatives considered.** `k = 1` (rejected: a single client is exactly the re-identification
harm). UI-only hiding (rejected: FR-012 demands server-side non-serialization). Cell-level
noise/differential privacy (rejected: over-engineering for descriptive in-product analytics;
deterministic reconciliation with source records, SC-001, would break). No anti-differencing
(rejected: US6-AS5 explicitly requires it).

---

## R6 — Export format + audited export + scope/suppression respect (C6; FR-015..FR-017)

**Decision.** Two export formats, mirroring 013's audited export exactly: **CSV** (pure
serializer, the metrics-as-rows the dashboard shows) and **PDF** (the dependency-free
server-renderer 013 already ships, reused for analytics report layout). The export runs the
**same** role-/tenant-scoped, suppression-applied computation as the dashboard for the
viewer's permitted scope/range — so a HOST export is own-scope, a non-billing role's export
omits revenue, and a suppressed cell exports the suppressed sentinel (never the value). Every
export: (1) writes an `AnalyticsExport` row (the "who exported what scope/range when" trail,
the `AttendanceExport` analog) and (2) emits `analytics.exported` through the **existing 009
`AuditRecorder`** (actor, report kind, scope, range, format, rowCount, correlationId) in the
same flow — **no unaudited export path**. An empty range yields a valid empty artifact
(header-only CSV / empty-state PDF), still audited (rowCount 0).

**Rationale.** C6 + Article XIV (an export of org data is trust-relevant → the append-only
hash-chained log via `AuditPort`) + Article IX (content-free, suppression-applied). This is a
verbatim reuse of the 013 `AttendanceExportService` + `AttendanceExport` + `attendance.exported`
pattern (same recorder, same DTO discipline, same empty-artifact handling), so it inherits the
hash chain and the audited-export tests. Leaving the file shape to the plan (CSV+PDF) keeps the
spec technology-agnostic; CSV+PDF matches the only export formats the product already produces.

**Alternatives considered.** XLSX/JSON export (rejected for MVP: CSV+PDF is the established
shape; additive later). A separate analytics audit store (rejected: Article XIV / Assumptions —
one audit store, 009's). Persisting the artifact bytes (rejected: 013 returns bytes inline and
records only the trail row; same here — data minimization).

---

## R7 — Org-timezone day bucketing + DST + empty/edge ranges (C2/edge cases; FR-006)

**Decision.** Day buckets use the **organization timezone**: `Organization.defaultTimezone`
(IANA, default `Asia/Kolkata`) is the org calendar source (consistent with 002's meeting tz).
The refresh job converts each source row's UTC instant to the org tz and assigns it to that
**local calendar day** (`bucketDate` = a `DATE` column, the local day). Range filters
(`from`/`to`, or presets last-7/30/90) are interpreted as **local days** in the org tz and
matched against `bucketDate` (a half-open `[from, to]` day range), so a DST-crossing range
buckets every local day exactly once (no double-count, no drop). An empty range / a range with
no activity returns **zero/empty** facts (a valid empty result, never an error, never a stale
prior value).

**Rationale.** Spec C2/Assumptions ("ranges interpreted in the organization's timezone";
"empty range yields a valid empty result"; "a range crossing a DST boundary is bucketed
consistently"). Storing the local `bucketDate` at refresh time makes day-bucketing
deterministic and DST-safe (the conversion happens once, server-side, against the org tz) and
makes range queries a simple indexed `bucketDate BETWEEN`. The default `Asia/Kolkata` (no DST)
keeps the MVP tele-therapy vertical trivially correct while the logic stays general.

**Alternatives considered.** UTC-day bucketing (rejected: "this week" would not mean the org's
week; spec requires org tz). Per-viewer timezone (rejected: ambiguous, non-reconcilable; the
org calendar is the single truth, matching 002). Bucketing at read time from UTC instants
(rejected: repeated tz math per request + DST edge bugs; bucket-once-at-refresh is simpler and
faster).

---

## R8 — Vertical report sets over a shared model (C2/FR-007; Article II)

**Decision.** The derived `AnalyticsDailyFact` model is **shared across verticals**; the
vertical only selects **which metricKeys + labels + emphasis** appear. The org's active
vertical is resolved from its meeting templates (`MeetingTemplate.vertical`:
`LEGAL|THERAPY|EDUCATION|FITNESS`) — the org's predominant/active template vertical, with the
standing **MVP default = THERAPY** when unset. A `VerticalReportSet` registry (a pure
in-code map, the `meeting-selection.registry` precedent) maps vertical → ordered metricKeys +
i18n label keys. Switching the vertical changes the **report set/labels/emphasis**, not the
underlying facts or history (no recompute of history implied).

**Rationale.** C2/FR-007 + Article II (niche-aware UX) + the standing decision (vertical metric
sets parameterized by template/vertical) + the existing `TemplateVertical` enum and
`@@unique([organizationId, vertical, name])` template model. A code registry (not a table)
keeps the report-set definition versioned-with-code and avoids a config surface this feature
does not own. MVP ships the THERAPY set fully; LEGAL/EDUCATION/FITNESS are V1 sets over the
same substrate (Assumptions).

**Alternatives considered.** A per-vertical analytics engine/table (rejected: spec demands one
shared model, "niche-aware presentation, not separate engines"). A DB-stored report-set config
(rejected: this feature reports on, but does not own, org config; a code registry is the 011
precedent).

---

## R9 — Frontend: charting library + accessible data-table alternatives + i18n (FR-024; Articles XIX/XX)

**Decision.** Add **`recharts`** (React 19-compatible, SVG, lightweight) to `apps/admin` for
the dashboards. **Every chart is paired with an accessible `<table>`** rendering the identical
numbers (a `ChartWithTable` wrapper exposing a "show data table" toggle that is always present
in the DOM for screen readers) — the chart is `aria-hidden` decoration, the table is the
source of truth (WCAG 2.2 AA, status never color-only). Data flows through **TanStack Query
v5 over the generated `@repo/api-client` only** (Article XIX — no bespoke fetch); MSW handlers
are generated from the OpenAPI contract via the existing `openapi-msw` layer (Article XX). All
labels/numbers/dates use **react-i18next** with `Intl.NumberFormat`/`Intl.DateTimeFormat`
localized formatting (en + hi locale files). A practitioner-scoped view reuses the same
components with the own-scope endpoint.

**Rationale.** FR-024 + the cross-cutting accessibility/i18n requirements + the plan prompt
("a charting lib; react-i18next (localized number/date); accessible chart alternatives (data
tables); MSW mocks"). `recharts` is the lowest-friction React-19 SVG charting choice and is
purely presentational (no a11y reliance on it — the table carries semantics). The admin app
already has TanStack Query, react-i18next, MSW, and `openapi-msw` wired, so this adds only the
chart lib + components + locale keys.

**Alternatives considered.** `visx`/`nivo`/`chart.js` (rejected: heavier or canvas-based —
canvas defeats the data-table-is-truth a11y model; `recharts` SVG + a real `<table>` is the
cleanest WCAG path). Hand-rolled SVG (rejected: needless cost). A new admin route group only
(the practitioner own-scope view) is added; no second app (the practitioner analytics live in
the admin SPA's own-scope surface — `apps/web` host surface is out of scope for MVP analytics).

---

## R10 — Module placement, composition, and the audit-action allowlist (Article XI/XIV; build order)

**Decision.** A new **`AnalyticsModule`** under `apps/api/src/analytics` (a 009/013 **sibling**,
like `AdminModule`), imported into `app.module.ts`. It imports `AuthModule`, `RbacModule`,
`AuditModule` (the live 009 recorder), and reads sources via the **global `PRISMA`** client
(the refresh job, cross-table, like the sweepers) and via `TenantPrismaService` (the
request-scoped read endpoints, org-scoped). It adds `analytics.exported` (and
`analytics.action_denied` for own-scope/billing-gated default-deny denials) to
`@repo/shared/audit` `ANALYTICS_ACTIONS` and to the API recorder's `KNOWN_ACTIONS` allowlist
(or the in-tx audit write throws "Unknown audit action"). It adds `analytics:read` to
`@repo/shared/rbac` `PERMISSIONS` + `ROLE_PERMISSIONS` (R4). All endpoints are declared with
`@nestjs/swagger` decorators (OpenAPI 3.1 source of truth) and consumed via the regenerated
`@repo/api-client`.

**Rationale.** Mirrors the `AdminModule`/`AttendanceModule` composition exactly (the SIBLING
pattern, reuse-not-redefine of the audit/RBAC/tenant stack). Build order: every consumed
signal (002/003/004/008/009/012/013/014/015) is **lower-numbered and already built**, so this
feature is a pure read-only consumer — **no upstream port/stub seam to define** and it
introduces no seam for a higher-numbered feature (Assumptions/Deferred dependencies). The
audit-action + permission registrations are the established cross-feature wiring (every
feature 011–017 added its action group + read permission the same way).

**Alternatives considered.** Folding analytics into `AdminModule` (rejected: 014 explicitly
excluded trend/usage analytics and named 018 the owner — separate module keeps the C5 boundary
clean). A standalone microservice (rejected: monorepo single-API convention; in-product
read-models, Article IV residency).

---

## R11 — Deferred dependencies / V2 (Assumptions; orchestrator build-order rule)

**Decision.** **Predictive analytics & recommendations** are this feature's **own V2** layer —
not built now, documented as additive (the descriptive read-models are the substrate a future
predictive layer sits atop). There are **no upstream port/stub seams to define**: all consumed
signals are lower-numbered and already built (009/013/002/003/004/008/012/014/015), consumed
read-only; the export audit flows through the **existing** 009 `AuditPort` (no new audit seam).
This feature **owns no capability an earlier feature stubbed**, so there is no stub→real
replacement to perform here (it only adds derived read-models + new endpoints).

**Rationale.** Spec C7 + Assumptions + the orchestrator build-order rule (V2 stays documented;
depend on already-built lower-numbered features; no seam invention for higher-numbered ones).

**Carried into `plan.md` → "Deferred dependencies".**
