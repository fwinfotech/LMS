# `GET /orgs/{orgId}/analytics/vertical` — vertical-specific report set (US5)

Returns the **vertical-appropriate report set** for the organization's active vertical, over
the **same shared derived models**, with vertical labels and emphasized metrics. (FR-007/SC-003.)

## Auth & scope

- `@OrgScoped` + `@RequirePermission('analytics:read')`. Org-wide for Owner/Admin/Auditor; a
  HOST sees its own-scope slice of the vertical set (same own-scope rule as `practitioner.md`).
- Foreign `:orgId` → **404 NOT_FOUND**.

## Request (query)

| Param | Type | Notes |
|---|---|---|
| `preset` / `from` / `to` | as `usage.md` | org-tz days |
| `vertical` | `LEGAL \| THERAPY \| EDUCATION \| FITNESS`? | override the resolved active vertical (preview); default = the org's active vertical (R8), falling back to `THERAPY` (MVP) |

## Response `200` — `AnalyticsReportDto`

`vertical` echoes the resolved/selected vertical. `series`/`totals` cover that vertical's set
over the shared facts (R8):
- **THERAPY** → `noShow.rate` + `therapy.recurrence` (repeat-engagement).
- **LEGAL** → `legal.consultationCompletion`.
- **EDUCATION** → `attendance.present|partial|absent` + `education.certificateIssuance`.
- **FITNESS** → `fitness.retention` (class return rate).

The underlying derived model is **shared**; only the selected metricKeys + i18n label keys +
emphasis change (niche-aware presentation, not separate engines). Switching `vertical` changes
the set/labels, not the facts or history. Suppression + content-free apply.

## Errors

| Status | Code | When |
|---|---|---|
| 403 | `PERMISSION_DENIED` | actor lacks `analytics:read` |
| 404 | `NOT_FOUND` | foreign org |
| 409 | `INVALID_DATE_RANGE` | bad range |

## Acceptance mapping

US5-AS1..AS5, SC-003 (vertical set over shared model, switching changes set not data), SC-001
(e.g. certificate issuance reconciles with 013 certificates), SC-006, SC-007.
