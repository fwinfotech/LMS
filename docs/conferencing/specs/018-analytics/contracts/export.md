# `POST /orgs/{orgId}/analytics/export` — audited export of any report (US4 / US6)

Exports a report's metrics for the viewer's permitted scope/range as **CSV** or **PDF**. The
artifact contains exactly the **content-free, suppression-applied aggregates** the dashboard
shows; **every export is audited** through the 009 trail. (FR-015..FR-017/SC-008.)

## Auth & scope

- `@OrgScoped` + `@RequirePermission('analytics:read')`. The export runs the **same** scope rules
  as the report being exported:
  - `reportKind=USAGE|VERTICAL|COMPLIANCE` → org-wide (Owner/Admin/Auditor); a HOST is denied
    org-wide and may only export `PRACTITIONER` (own-scope).
  - `reportKind=PRACTITIONER` → own-scope for a HOST (`scopeKey=host:<self>`); Owner/Admin may
    export a named `hostAccountId`.
  - `reportKind=REVENUE` → additionally requires `billing:read` (billing-gated, as `revenue.md`).
  - A cross-scope / cross-org / billing-gated violation → **403 ANALYTICS_SCOPE_DENIED**,
    recorded `analytics.action_denied`. A practitioner can only export their own data; a viewer
    can only export their own org's data (FR-017/SC-008).
- Foreign `:orgId` → **404 NOT_FOUND**.

## Request (body) — `AnalyticsExportRequestDto`

| Field | Type | Notes |
|---|---|---|
| `reportKind` | `USAGE \| PRACTITIONER \| REVENUE \| VERTICAL \| COMPLIANCE` | which report |
| `format` | `csv \| pdf` | artifact format |
| `preset` / `from` / `to` | as the read endpoints | org-tz days; `from <= to` |
| `hostAccountId` | `string`? (uuid) | for `PRACTITIONER` by Owner/Admin |
| `vertical` | enum? | for `VERTICAL` (default = active vertical) |

## Response `200`

The artifact bytes inline (the 013 export precedent — artifact not persisted):
- `Content-Type: text/csv; charset=utf-8` (CSV) or `application/pdf` (PDF);
- `Content-Disposition: attachment; filename="analytics-<reportKind>-<from>_<to>.<ext>"`.

**Side effects (always, no unaudited path):** writes an `AnalyticsExport` trail row
(reportKind/scope/vertical/range/format/rowCount/suppressedCellCount/actor/correlationId) **and**
emits `analytics.exported` through the 009 `AuditRecorder` (actor, reportKind, scope, range,
format, rowCount, correlationId; target = `Organization` for org-wide, the host account for
own-scope). An empty range → a valid empty artifact (header-only CSV / empty-state PDF),
`rowCount: 0`, still audited. A suppressed cell exports the suppressed sentinel (never the
value); `suppressedCellCount` is recorded for transparency.

## Errors

| Status | Code | When |
|---|---|---|
| 403 | `PERMISSION_DENIED` | actor lacks `analytics:read` (or `billing:read` for REVENUE) |
| 403 | `ANALYTICS_SCOPE_DENIED` | cross-scope / cross-host / billing-gated export attempt |
| 404 | `NOT_FOUND` | foreign org |
| 409 | `INVALID_DATE_RANGE` | `from > to` / malformed range |

## Acceptance mapping

US4-AS1..AS5, US6-AS1/AS3 (export carries suppressed sentinel, never the value), SC-008 (export
audited + scope-respecting + no unaudited path), SC-007 (suppression in exports), SC-010 (no
cross-org export).
