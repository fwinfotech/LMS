# `GET /orgs/{orgId}/analytics/compliance-summary` — read-only org compliance roll-up (FR-009)

A **read-only reporting roll-up** of existing compliance signals over a range — consent
currency (012), attendance/certificate completeness (013), audit-trail presence (009), and
retention-configured-per-class (014). **Composes existing signals; does not re-compute posture,
own the 014 checklist/score, or change configuration** (C5).

## Auth & scope

- `@OrgScoped` + `@RequirePermission('analytics:read')`. Org-wide; Owner/Admin/Auditor.
- Foreign `:orgId` → **404 NOT_FOUND**.

## Request (query)

`preset` / `from` / `to` as `usage.md` (org-tz days).

## Response `200` — `AnalyticsReportDto`

`scope: "org"`. `series`/`totals` over derived facts that **reference** the source signals
(read-only): `consent.currentRate` (current acceptances over required, from 012 read-models),
`attendance.completenessRate` + `certificate.issuanceRate` (013), `audit.coverage` (sessions
with an audit timeline present, 009), `retention.configuredClasses` (count of data classes with
an org retention value, 014). These are a **reporting view over a range** — for the
current-posture checklist/health-score the surface is feature 014's
`/orgs/{orgId}/admin/compliance` (this endpoint does not duplicate or recompute it).
Suppression + content-free apply.

## Errors

| Status | Code | When |
|---|---|---|
| 403 | `PERMISSION_DENIED` | actor lacks `analytics:read` |
| 404 | `NOT_FOUND` | foreign org |
| 409 | `INVALID_DATE_RANGE` | bad range |

## Acceptance mapping

FR-009 (read-only roll-up, composes existing signals, does not own posture/config), SC-001
(reconciles with the source signals), SC-006, SC-010, C5 (014/018 boundary).
