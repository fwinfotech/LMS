# `GET /orgs/{orgId}/analytics/practitioner` — practitioner own-scope productivity (US2)

Returns a practitioner's **own** activity (session frequency, attendance, no-show rate,
recurrence/retention for their caseload), strictly scoped to their own meetings/clients.
(FR-008/SC-004.)

## Auth & scope

- `@OrgScoped` + `@RequirePermission('analytics:read')`.
- **Own-scope, enforced at the data-access layer.** A HOST sees only `scopeKey = host:<self>`
  facts (filtered in the query by `Meeting.hostAccountId == self`). Owner/Admin MAY pass
  `?hostAccountId=<id>` to view a specific practitioner's productivity (org-wide oversight);
  Auditor likewise read-only. A HOST passing another `hostAccountId` (or omitting it to request
  org-wide) → **403 ANALYTICS_SCOPE_DENIED**, recorded `analytics.action_denied` (a crafted
  cross-scope request is **denied, not hidden**).
- Foreign `:orgId` → **404 NOT_FOUND**.

## Request (query)

| Param | Type | Notes |
|---|---|---|
| `preset` / `from` / `to` | as `usage.md` | org-tz days |
| `hostAccountId` | `string`? (uuid) | Owner/Admin only; a HOST is ignored/denied if it names another |

## Response `200` — `AnalyticsReportDto`

`scope: "host:<accountId>"`. `series`/`totals` cover the own-scope metricKeys: `meeting.held`
(own), `attendance.present|partial|absent` (own), `noShow.rate` (own caseload), plus the
**vertical-emphasized** own-scope metric (therapy `therapy.recurrence`; fitness
`fitness.retention`; legal `legal.consultationCompletion`; education
`education.certificateIssuance`). All suppression-applied — a practitioner whose caseload is
`< k` distinct clients gets `{ suppressed: true }` (no value), so a one-client no-show rate is
never a back-door (US6/SC-007).

## Errors

| Status | Code | When |
|---|---|---|
| 403 | `PERMISSION_DENIED` | actor lacks `analytics:read` |
| 403 | `ANALYTICS_SCOPE_DENIED` | HOST requests another host's / org-wide scope |
| 404 | `NOT_FOUND` | foreign org |
| 409 | `INVALID_DATE_RANGE` | bad range |

## Acceptance mapping

US2-AS1..AS5, SC-004 (own-scope enforced at data-access layer; negative/bypass case), SC-001
(reconciles with the practitioner's own records), SC-006, SC-007, SC-003 (vertical emphasis).
