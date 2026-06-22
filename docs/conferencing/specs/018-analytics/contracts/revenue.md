# `GET /orgs/{orgId}/analytics/revenue` — revenue per active seat (US3, billing-gated)

Returns revenue per active seat, seat utilization (granted vs. active), and the trend over a
range — derived from billing signals (015), shown as **aggregates only**, **gated to the
billing-permitted role**. (FR-010/SC-005.)

## Auth & scope

- `@OrgScoped` + `@RequirePermission('analytics:read')` **and** `@RequirePermission('billing:read')`
  (both required — the billing gate reuses the existing 015 read permission; no new permission,
  R4). Owner/Admin/Auditor hold `billing:read`; **HOST does not** → a HOST request → **403
  PERMISSION_DENIED** (default-deny, the billing-gating negative case, SC-005).
- A role with `analytics:read` but **without** `billing:read` requesting revenue → **403** and
  recorded `analytics.action_denied` (revenue figures visible only to the billing-permitted
  role; not partially fulfilled).
- Foreign `:orgId` → **404 NOT_FOUND**.

## Request (query)

`preset` / `from` / `to` as `usage.md` (org-tz days).

## Response `200` — `AnalyticsReportDto`

`scope: "org"`. `series`/`totals`: `revenue.perActiveSeat`, `seat.granted`, `seat.activeUsed`,
`seat.utilizationRate` (active ÷ granted). **Aggregates only** — never an individual's payment
detail or an invoice line; derived from `Invoice.totalMinor` / `Subscription.seats` /
`SeatGrant.seats` (reconciles with the subscription/seat records, SC-005). Suppression applies
(an org with `< k` active seats → utilization/per-seat `{ suppressed: true }`).

## Errors

| Status | Code | When |
|---|---|---|
| 403 | `PERMISSION_DENIED` | actor lacks `analytics:read` or `billing:read` (HOST/non-billing) |
| 404 | `NOT_FOUND` | foreign org |
| 409 | `INVALID_DATE_RANGE` | bad range |

## Acceptance mapping

US3-AS1..AS5, SC-005 (billing-derived + reconciles + aggregates-only + billing-gated negative),
SC-010 (org A never sees org B revenue).
