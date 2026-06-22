# Data Model: Analytics & Reporting (feature 018)

**Additive only.** No existing model or column is rewritten. This feature OWNS three new,
org-scoped Prisma models (the derived read-model substrate + the refresh ledger + the
audit-of-export trail) and reuses — does not reshape — every source model it consumes
(`AttendanceRecord`/`Certificate` 013, `MediaSession`/`ParticipantMediaState` 004,
`Meeting`/`MeetingOccurrence`/`JoinLink` 002, `LobbyArrival` 003, `Recording` 008,
`Subscription`/`SeatGrant`/`Invoice` 015, `ConsentRecord` 012, `AuditEvent` 009,
`MeetingTemplate.vertical` 011). The migration is `packages/database/prisma/migrations/
20260612120000_analytics/migration.sql` (additive `CREATE TYPE`/`CREATE TABLE`/`CREATE INDEX`
only; no `ALTER` of another feature's table). Schema source of truth:
`packages/database/prisma/schema.prisma` (Article XVI). Connection URL lives in
`prisma.config.ts` (Prisma 7 — no `url` in schema).

All three models carry `organizationId` leading a `@@index`/`@@unique`, so they participate in
the `TenantPrismaService` tenant boundary (Article VII). **No model holds a content column**
(no message body, file bytes, recording media) — content-free by construction (FR-004/SC-006).

---

## 1. `AnalyticsDailyFact` — the derived read-model (owned; FR-001..FR-005)

A pre-computed, per-day, per-dimension aggregate over existing signals. **One row per**
`(organizationId, metricKey, bucketDate, dimensionKey, scopeKey)`. Holds **metrics only**
(counts, durations, rates, occupancy) plus the privacy `cohortSize`. Reads come exclusively
from this table; the refresh job (R2) is the only writer.

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `organizationId` | `String` | tenant boundary (FR-021) |
| `metricKey` | `String` | e.g. `meeting.held`, `attendance.present`, `noShow.rate`, `room.occupancy`, `revenue.perActiveSeat` (R3) |
| `bucketDate` | `DateTime @db.Date` | the **org-timezone local calendar day** (R7) the fact covers |
| `dimensionKey` | `String @default("_all")` | the breakdown axis value (e.g. a `roomName`/`meetingId` for occupancy, `_all` for org totals) |
| `scopeKey` | `String @default("org")` | `org` (org-wide) or `host:<accountId>` (practitioner own-scope, R4) so own-scope reads hit pre-computed rows |
| `numerator` | `Float?` | metric numerator (e.g. present count, completed sessions) |
| `denominator` | `Float?` | metric denominator for rate metrics (e.g. invited, scheduled); null for plain counts |
| `valueNumeric` | `Float?` | the resolved scalar (count / sum / computed rate); null when only num/den are stored |
| `cohortSize` | `Int @default(0)` | distinct **individuals** contributing — the suppression denominator (R5); 0/`_all`-org metrics are non-suppressible org totals |
| `suppressible` | `Boolean @default(false)` | true = a per-individual-derivable metric subject to small-cohort suppression (R5) |
| `sourceHighWaterMark` | `DateTime` | the source `updatedAt` cursor this fact was computed at (reconciliation marker, FR-003) |
| `refreshRunId` | `String` | FK → `AnalyticsRefreshRun` that produced/last-updated this fact |
| `correlationId` | `String` | the refresh-run correlation id (Article XIII) |
| `createdAt` | `DateTime @default(now())` | |
| `updatedAt` | `DateTime @updatedAt` | |

Relations & constraints:
- `organization Organization @relation(fields: [organizationId], references: [id])`
- `refreshRun AnalyticsRefreshRun @relation(fields: [refreshRunId], references: [id])`
- `@@unique([organizationId, metricKey, bucketDate, dimensionKey, scopeKey])` — the
  **idempotency key**: the refresh upserts on this tuple, so a re-run overwrites the same row
  (no double-counting, FR-018/SC-009).
- `@@index([organizationId, scopeKey, metricKey, bucketDate])` — the primary range/scope read
  path (org-wide vs. `host:<id>` own-scope, day range).
- `@@index([organizationId, bucketDate])` — date-range scans across metrics.

> **Reconciliation (FR-003/SC-001):** each `valueNumeric`/`numerator`/`denominator` is derived
> from the source models named in R3; a re-derivation in a source feature changes the value at
> the next refresh (the upsert overwrites). Analytics never become a second source of truth.

---

## 2. `AnalyticsRefreshRun` — the server-authoritative refresh ledger (owned; FR-018..FR-020)

One row per refresh tick. Source of the dashboard **"as of"** freshness time and the
missed-tick health signal (Article X).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `startedAt` | `DateTime @default(now())` | tick start |
| `finishedAt` | `DateTime?` | set on success; **the latest non-null `finishedAt` is the global "as of"** |
| `status` | `String @default("RUNNING")` | `RUNNING` \| `SUCCEEDED` \| `FAILED` (recoverability: a FAILED/missed run is reconciled by the next, FR-020) |
| `bucketsRefreshed` | `Int @default(0)` | facts upserted this run (heartbeat) |
| `sourceHighWaterMark` | `DateTime?` | the max source `updatedAt` consumed — the next run's claim watermark |
| `triggeredBy` | `String @default("CRON")` | `CRON` (server schedule) \| `MANUAL_TEST` (the directly-invocable path); **never client-driven** (FR-018) |
| `correlationId` | `String` | Article XIII |
| `createdAt` | `DateTime @default(now())` | |

Relations & constraints:
- `facts AnalyticsDailyFact[]` (back-relation)
- `@@index([status, startedAt])` — claim/health scans + latest-success lookup.

> This run-ledger is **org-agnostic** (a single global refresh sweeps all orgs, like the
> retention sweepers); per-org facts carry their own `organizationId`. The "as of" returned to a
> viewer is the latest `SUCCEEDED.finishedAt`; `freshnessWindowSeconds = 900` is a documented
> constant (R2). It carries **no** `organizationId` and is never exposed cross-tenant (only the
> derived `asOf` timestamp is surfaced to viewers).

---

## 3. `AnalyticsExport` — the audit-of-export trail (owned; FR-015..FR-017, the `AttendanceExport` analog)

A lightweight "who exported what scope/range when" row written on every export (the artifact
bytes are returned inline, never persisted — data minimization). Complements the
`analytics.exported` 009 audit event.

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `organizationId` | `String` | tenant boundary (FR-021) |
| `reportKind` | `String` | `USAGE` \| `PRACTITIONER` \| `REVENUE` \| `COMPLIANCE` \| `VERTICAL` (the report exported) |
| `scopeKey` | `String` | `org` or `host:<accountId>` (own-scope export, FR-017) |
| `vertical` | `String?` | the vertical report set, when `reportKind=VERTICAL` |
| `rangeFrom` | `DateTime?` | org-tz day range start (null = open) |
| `rangeTo` | `DateTime?` | org-tz day range end |
| `format` | `String` | `CSV` \| `PDF` |
| `rowCount` | `Int @default(0)` | rows in the artifact (0 = valid empty export, still audited) |
| `suppressedCellCount` | `Int @default(0)` | cells suppressed in the artifact (transparency; never the values) |
| `exportedByAccountId` | `String` | the acting viewer |
| `correlationId` | `String` | Article XIII (matches the emitted `analytics.exported` event) |
| `createdAt` | `DateTime @default(now())` | |

Relations & constraints:
- `organization Organization @relation(fields: [organizationId], references: [id])`
- `@@index([organizationId, createdAt(sort: Desc)])` — the export history.

---

## 4. `Organization` back-relations (additive)

Add three back-relation arrays to `Organization` (additive, the established per-feature
pattern — `recordings Recording[]`, `attendanceExports AttendanceExport[]`, etc.):

```prisma
// Feature 018 back-relations (additive).
analyticsDailyFacts AnalyticsDailyFact[]
analyticsExports    AnalyticsExport[]
```

(`AnalyticsRefreshRun` is org-agnostic — no `Organization` back-relation.)

---

## 5. Enums

No new database enum is required (metricKey/reportKind/status/scopeKey are `String`s with a
documented value set, matching the `AttendanceExport.scope`/`format` String convention and the
sweeper `status` Strings). Vertical reuses the **existing** `TemplateVertical` enum (011) —
analytics does not redefine it; the report-set registry (R8) is a code map, not a table.

---

## 6. RBAC + audit catalog additions (`@repo/shared`, additive)

These are **product law**, not tenant data; they live in `@repo/shared` and are imported by
the API guard/recorder and by the frontend (to hide/disable UI, never to authorize).

- `@repo/shared/rbac` `PERMISSIONS`: add **`analytics:read`** (non-mutating). Grant in
  `ROLE_PERMISSIONS` to **OWNER, ADMIN, AUDITOR, HOST** (HOST own-scoped via query, R4). It is
  **not** added to `MUTATING_PERMISSIONS` (Auditor read-only invariant) nor
  `PRIVILEGED_PERMISSIONS` (a read, no MFA step-up). Revenue reuses the existing
  **`billing:read`** gate (no new permission).
- `@repo/shared/audit`: add **`ANALYTICS_ACTIONS = ['analytics.exported',
  'analytics.action_denied'] as const`** + `type AnalyticsAction`, and add `AnalyticsAction` to
  the `AuditEventInput.action` union. The API `AuditRecorder` `KNOWN_ACTIONS` allowlist must
  spread `...ANALYTICS_ACTIONS` (or an in-tx write throws "Unknown audit action"). Event
  payloads carry **facts only** (reportKind/scope/range/format/rowCount) — never content, never
  a suppressed value (FR-016/SC-008).

> The `rbac.test.ts` matrix test will automatically prove the Auditor cannot perform any
> analytics mutation (there is none) and holds only the read; add the `analytics:read` row to
> the existing per-role expectations.

---

## 7. Tenant scoping & content-free invariants (Articles VII / IX)

- Every owned model has `organizationId` leading a `@@unique`/`@@index`; request-scoped reads
  go through `TenantPrismaService.tenant.*` (org bound by the guard-validated `:orgId`), so a
  foreign org sees nothing (FR-021/SC-010). The cross-table **refresh job** uses the global
  `PRISMA` client (like the sweepers) but writes each fact with its correct `organizationId`
  derived from the source row.
- **No content column exists** on any owned model and the refresh queries `select` only
  metric/id/timestamp columns from the source models — a crafted request can never surface
  content (FR-004/SC-006), enforced at the data-access layer, not the UI.
- **Own-scope** is materialized as `scopeKey = 'host:<accountId>'` facts **and** enforced again
  in the read query (a HOST request is filtered to `scopeKey IN ('host:<self>')`; a crafted
  request for another host's `scopeKey` or `org` is denied → 403, FR-022/SC-004).
