# `GET /orgs/{orgId}/analytics/usage` — org-wide core usage metrics (US1)

Returns the core usage metric set for the acting organization over a date range, from the
derived read-models. Org-wide; Owner/Admin/Auditor. (FR-002/FR-005/FR-006/SC-001.)

## Auth & scope

- `@OrgScoped` + `@RequirePermission('analytics:read')`.
- Org-wide: Owner/Admin/Auditor. A HOST holds `analytics:read` but the **usage** endpoint is the
  org-wide surface — a HOST request is denied org-wide data and directed to
  `/analytics/practitioner` (→ **403 ANALYTICS_SCOPE_DENIED**, recorded `analytics.action_denied`).
- Foreign `:orgId` → **404 NOT_FOUND**.

## Request (query)

| Param | Type | Notes |
|---|---|---|
| `preset` | `last7 \| last30 \| last90`? | convenience range (org-tz days) |
| `from` | `string`? (`YYYY-MM-DD`) | org-tz local day; required if no `preset` |
| `to` | `string`? (`YYYY-MM-DD`) | org-tz local day; `from <= to` |
| `metrics` | `string[]`? | optional subset of metricKeys; default = full core set |

DTO `UsageQueryDto` (class-validator): `@IsOptional` + `@IsIn` preset; `@Matches(/^\d{4}-\d{2}-\d{2}$/)`
dates; `from <= to` cross-field check → **409 INVALID_DATE_RANGE** when violated.

## Response `200` — `AnalyticsReportDto` (see README envelope)

`series`/`totals` cover the core metricKeys (R3): `meeting.held|scheduled|cancelled`,
`user.active`, `session.durationSec` (sum + avg + p50), `attendance.present|partial|absent`,
`recording.count|durationSec`, `noShow.rate`, `inviteToJoin.rate`, `room.occupancy` (per-room
dimension, ranked). `scope: "org"`. Suppressible metrics carry `cohortSize`; a `< k` cohort is
`{ suppressed: true }` (no value). Empty range → all-empty `series`/`totals` (valid, FR-006).

## Errors

| Status | Code | When |
|---|---|---|
| 403 | `PERMISSION_DENIED` | actor lacks `analytics:read` |
| 403 | `ANALYTICS_SCOPE_DENIED` | HOST requests the org-wide surface (own-scope only) |
| 404 | `NOT_FOUND` | foreign/non-member org |
| 409 | `INVALID_DATE_RANGE` | `from > to` or malformed range |

## Acceptance mapping

US1-AS1..AS6, SC-001 (reconciles with source records), SC-002 (range/empty/DST), SC-006
(content-free), SC-010 (tenant isolation), SC-009 (`asOf` freshness; reads from facts only).
