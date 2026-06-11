# Contracts: Meeting Creation & Scheduling (002)

OpenAPI 3.1 is the single source of truth (Article XI): these files document **what the
`@nestjs/swagger`-emitted contract MUST contain**; the generated `@repo/api-client` is regenerated
from it and consumed by frontends (Article XIX). Conventions, the error envelope, and 403/409
semantics are inherited from feature 001 (`specs/001-identity-orgs-access/contracts/README.md`) and
restated here only where this feature adds codes or semantics.

## Conventions (inherited from 001)

- **Auth**: member endpoints require a Bearer access token (feature-001 `AuthGuard`) and a
  permission (`PermissionsGuard`, default-deny). Public join endpoints are `@Public()`.
- **Org scoping**: member endpoints are `@OrgScoped()` and live under `/orgs/:orgId/...`; a foreign
  `:orgId` is **404** (cross-tenant indistinguishable from nonexistent — feature-001 FR-010).
- **Error envelope**: `{ "code": <ErrorCode>, "message": string, "details"?: object }`. Clients
  branch on `code`, never `message`.
- **Pagination**: cursor-based, `?limit=&cursor=`, response `{ items, nextCursor }` (feature-001
  `common/pagination.ts`).
- **Timezones**: every instant in a response is **UTC ISO-8601**; the meeting/occurrence `timezone`
  (IANA id) is included so the client converts to the **viewer's local zone** (R2). The server never
  returns local-only wall-clock times.
- **Validation**: class-validator DTOs + global `ValidationPipe` (whitelist + forbidNonWhitelisted);
  IANA timezone strings and RRULE strings are validated at the boundary.

## Error codes (NEW for this feature — added to `apps/api/src/common/error-codes.ts`)

| Code | HTTP | Meaning |
|---|---|---|
| `INVALID_MEETING_STATE` | 409 | Action requires an incompatible meeting/occurrence state (edit/reschedule a cancelled or ended item) — Article XII (FR-024). |
| `MEETING_START_IN_PAST` | 400 | Scheduled start (or edited occurrence start) is in the past — use "start now" (FR-004, edge case). |
| `INVALID_DURATION` | 400 | Non-positive duration (FR-004). |
| `RECURRENCE_EMPTY` | 400 | Recurrence rule yields zero occurrences (FR-004, edge case). |
| `INVALID_RECURRENCE_RULE` | 400 | Malformed RRULE / unsupported FREQ / no termination handling beyond horizon contract (FR-011). |
| `INVALID_TIMEZONE` | 400 | Not a valid IANA timezone id (FR-002/FR-010). |
| `PLAN_LIMIT_EXCEEDED` | 403 | A configured plan-tier limit (duration cap or concurrent-meeting cap) would be exceeded (FR-039, C4). |
| `DELEGATION_REQUIRED` | 403 | Assistant acted for a host without a live delegation (FR-027, C5). |
| `JOIN_LINK_INVALID` | 403 | Token bad signature / wrong purpose / unknown link. |
| `JOIN_LINK_REVOKED` | 403 | Link revoked (e.g. meeting cancelled) (FR-019/FR-023). |
| `JOIN_LINK_EXPIRED` | 403 | Outside the link validity window after end+grace (FR-019/FR-020). |
| `MEETING_NOT_STARTED` | 409 | Join attempted before the join window opens (FR-020) — body carries `startsAt` + `timezone` for local display. |
| `MEETING_ENDED` | 409 | Join attempted after end + grace (FR-020). |
| `MEETING_CANCELLED` | 409 | Join attempted for a cancelled meeting/occurrence (FR-023, US4-AS2). |
| `LINK_SCOPE_MISMATCH` | 403 | Link used for a different meeting/occurrence than it was issued for (FR-018, US3-AS4). |

Reused from 001: `VALIDATION_FAILED`, `PERMISSION_DENIED`, `NOT_FOUND`, `NOT_IN_ORGANIZATION`,
`MFA_ENROLLMENT_REQUIRED`, and the guest codes (`GUEST_AUTHORIZATION_*`, `INVALID_TOKEN`) on the
participant join path.

## Permissions (NEW — added to `packages/shared/src/rbac.ts`, R5)

`meeting:create`, `meeting:read`, `meeting:read:any`, `meeting:update`, `meeting:cancel`,
`meeting:delegate:manage`, `meeting:schedule:delegated`. Role grants per FR-026 (matrix in
research R5). HOST-scope ("own meetings") is a **query-level filter** at the data-access layer, not a
guard concern (mirrors 001's HOST guest own-scope).

## Contract files

| File | Surface |
|---|---|
| [meetings.md](./meetings.md) | Create (instant/scheduled/recurring), read, list, update, reschedule, cancel, start/end. |
| [occurrences.md](./occurrences.md) | List/read occurrences; single-occurrence edit/reschedule/skip/cancel; series edit/cancel. |
| [join-links.md](./join-links.md) | Issue/list/revoke host & participant links; **public** join-link resolution + participant join (reuses 001 guest identify). |
| [delegations.md](./delegations.md) | Grant/list/revoke Assistant→Host scheduling delegation. |
| [calendar.md](./calendar.md) | `.ics` export for a meeting and a series. |
| [reminders.md](./reminders.md) | Reminder schedule read; the firing seam (NotificationPort) — internal, no delivery here. |

## 403 vs 409 (Article XII, inherited)

- **403** = authenticated but not permitted (role/permission, MFA gate, plan limit, missing
  delegation) or an invalid/revoked/expired join token.
- **409** = a valid actor attempting an operation incompatible with current **state** (cancelled/
  ended meeting; join before window / after end). Never silently coerced.
- **404** = unknown id **or** a resource in another organization (tenant invisibility).
