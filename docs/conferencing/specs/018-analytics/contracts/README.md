# Contracts: Analytics & Reporting (feature 018)

OpenAPI-first (Article XI): these endpoints are declared with `@nestjs/swagger` decorators in
`apps/api/src/analytics`, emitted into `apps/api/openapi.json` via
`pnpm --filter @repo/api openapi:emit`, and consumed by the frontends ONLY through the
regenerated `@repo/api-client` (`pnpm --filter @repo/api-client generate`). No frontend
hand-writes request/response types (Article XIX).

All query/body inputs are class-validator DTOs behind the global `ValidationPipe`
(`whitelist` + `forbidNonWhitelisted`); date-range inputs are additionally runtime-validated
(Article XVII). **No DTO ever projects a content body, a secret, another org's data, or a
suppressed value** (FR-004/FR-011/SC-006/SC-007).

## Surfaces

| File | Surface | Method + path | Auth / permission |
|---|---|---|---|
| [usage.md](./usage.md) | Org-wide core usage metrics (US1) | `GET /orgs/{orgId}/analytics/usage` | `analytics:read` — Owner/Admin/Auditor (org-wide) |
| [practitioner.md](./practitioner.md) | Practitioner own-scope productivity (US2) | `GET /orgs/{orgId}/analytics/practitioner` | `analytics:read` — Host (own-scope) / Owner/Admin for a named host |
| [revenue.md](./revenue.md) | Revenue per active seat (US3, billing-gated) | `GET /orgs/{orgId}/analytics/revenue` | `analytics:read` **+** `billing:read` |
| [vertical.md](./vertical.md) | Vertical-specific report set (US5) | `GET /orgs/{orgId}/analytics/vertical` | `analytics:read` |
| [compliance-summary.md](./compliance-summary.md) | Read-only org compliance roll-up (FR-009) | `GET /orgs/{orgId}/analytics/compliance-summary` | `analytics:read` |
| [export.md](./export.md) | Audited export of any report (US4/US6) | `POST /orgs/{orgId}/analytics/export` | scope of the exported report (audited) |
| [errors.md](./errors.md) | Shared error envelope + 403/404/409 semantics | — | — |

## Cross-cutting conventions

- **Tenant isolation (FR-021/SC-010).** Every route is `@OrgScoped` (`/orgs/:orgId/...`) over
  `TenantPrismaService`; a foreign or non-member `:orgId` → **404 NOT_FOUND** (never a 403 that
  would confirm existence). One org can never read/export another's analytics — verified on
  every surface.
- **Role-/scope-visibility (FR-022/SC-011), default-deny.** A non-permitted actor → **403
  PERMISSION_DENIED** (the RBAC guard records `access.denied`). Own-scope and billing-gating are
  enforced **at the data-access layer**: a HOST request is filtered to its own `scopeKey`; a
  HOST (or any non-billing role) requesting revenue, or any actor requesting another scope, →
  **403 ANALYTICS_SCOPE_DENIED** recorded as `analytics.action_denied`. An ambiguous scope is
  denied (default-deny). The Auditor is read-only on every surface (it holds only
  `analytics:read`/`billing:read`, no mutation exists).
- **Derived & content-free (FR-004/SC-006).** Responses contain **metrics only** (counts,
  durations, rates, occupancy buckets) — no message/file/recording content. The read-models
  hold no content columns; a crafted request for a content field returns no content.
- **Small-cohort suppression (FR-011..FR-014/SC-007).** A suppressible metric over a cohort
  `< k` (`ANALYTICS_MIN_COHORT_SIZE`, default 5) is serialized as `{ "suppressed": true }`
  **with no numeric value present** — applied server-side, identically on every read and the
  export, default-deny, non-reconstructable by differencing.
- **Freshness (FR-019/SC-009).** Every read response carries `asOf` (ISO timestamp of the last
  successful refresh) and `freshnessWindowSeconds` (900); the indicator never claims data
  fresher than it is. Reads hit the derived facts only — never the hot operational tables.
- **Date range (FR-006/SC-002).** `from`/`to` are **org-timezone local calendar days** (or a
  `preset` of `last7|last30|last90`); an empty/no-activity range returns a valid empty result,
  never an error or a stale value. A DST-crossing range buckets each local day once.
- **Audit (FR-016/SC-008).** Only the **export** mutates trust-relevant state (it produces an
  artifact + writes a trail row + emits `analytics.exported` through the 009 recorder). The read
  endpoints are pure reads (no audit event beyond the guard's `access.denied` on a denied
  request). There is **no unaudited export path**.
- **Idempotency / invalid transitions (Article XII).** Reads are naturally idempotent. An
  export with an invalid range (`from > to`) → **409 INVALID_DATE_RANGE** (explicit, never
  coerced). Re-running an identical export re-produces the same artifact + a new audit/trail row
  (an export is a read-of-record, intentionally logged each time).
- **Correlation (Article XIII).** Every request carries `x-correlation-id` (or one is
  generated) flowing to logs + (for export) the audit event + the trail row.
- **Accessibility / i18n.** Not an API concern, but every status/label the UI renders from these
  payloads is an explicit enum/key (en + hi), never color-only; numbers/dates are localized
  client-side.

## Shared response envelope (read endpoints)

Every read endpoint returns a `AnalyticsReportDto`-shaped body:

```jsonc
{
  "asOf": "2026-06-14T09:40:00.000Z",      // last successful refresh (FR-019)
  "freshnessWindowSeconds": 900,            // documented bound (R2)
  "timezone": "Asia/Kolkata",               // org calendar used for bucketing (R7)
  "range": { "from": "2026-05-15", "to": "2026-06-14" }, // org-tz local days
  "scope": "org",                            // "org" | "host:<accountId>"
  "vertical": "THERAPY",                     // active vertical (where relevant)
  "series": [                                // per-metric, per-day buckets
    {
      "metricKey": "meeting.held",
      "dimension": "_all",
      "points": [ { "date": "2026-06-13", "value": 12 }, /* ... */ ]
    },
    {
      "metricKey": "noShow.rate",
      "dimension": "_all",
      "points": [ { "date": "2026-06-13", "value": 0.18, "cohortSize": 22 } ]
    },
    {
      "metricKey": "noShow.rate",
      "dimension": "host:abc",
      "points": [ { "date": "2026-06-13", "suppressed": true } ]   // cohort < k
    }
  ],
  "totals": [ { "metricKey": "meeting.held", "value": 312 } ]      // range roll-up
}
```

A suppressed point has `suppressed: true` and **omits `value`** entirely (the number is never
serialized). Numbers are raw (the client localizes via `Intl.NumberFormat`).
