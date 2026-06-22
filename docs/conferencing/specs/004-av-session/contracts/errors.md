# Contract: Typed error codes (feature 004)

The global filter (`apps/api/src/common/http-exception.filter.ts`) renders every
`AppException` as the binding envelope:

```json
{ "statusCode": 0, "code": "STRING", "message": "STRING", "correlationId": "STRING", "details": {} }
```

Clients branch on `code`, never on `message` (Article XI). New codes below are
**added to** `apps/api/src/common/error-codes.ts` (`ERROR_CODES`), the same
additive pattern features 002/003 used. Reused codes (`INVALID_TOKEN`,
`PERMISSION_DENIED`, `NOT_FOUND`, `MEETING_ENDED`, `MEETING_CANCELLED`,
`ROOM_LOCKED`) keep their existing meaning.

## New codes (feature 004)

| Code | Status | Meaning | FR / spec |
|---|---|---|---|
| `NOT_ADMITTED` | 403 | No `ADMITTED` `LobbyArrival` for this identity+meeting — media credential refused (default-deny). Recorded `media.access_refused` (reason `not_admitted`). | FR-024, US6-AS1, SC-009 |
| `MEDIA_CAPACITY_REACHED` | 409 | A configured per-meeting/plan cap (015/002 seam) would be exceeded by this join. Recorded `media.access_refused` (reason `capacity`). | FR-028, US6-AS6, SC-013 |
| `INVALID_MEDIA_STATE` | 409 | An action incompatible with the participant's current media lifecycle state (e.g. self-state change before connecting; observer attempting to publish; mode change on a terminal session). No state change. | FR-033, US6-AS3 |

## 403 vs 409 discipline (Articles VI, XII)

- **403 = authorization/admission refusal (default-deny).** The caller is not
  *allowed* to do this now: not admitted (`NOT_ADMITTED`), not a host
  (`PERMISSION_DENIED` on mode change — **recorded** `media.mode_change_denied`),
  bad token (`INVALID_TOKEN`), or no member permission (`PERMISSION_DENIED` on the
  staff roster read). 403s on trust-relevant control actions are audited
  (FR-022/FR-031); routine 403s (bad token) are not.
- **409 = invalid state transition (never silently coerced).** The request is
  well-formed and authorized but conflicts with current state: capacity reached
  (`MEDIA_CAPACITY_REACHED`), incompatible lifecycle (`INVALID_MEDIA_STATE`),
  terminal meeting (`MEETING_ENDED`/`MEETING_CANCELLED`), locked room on rejoin
  (`ROOM_LOCKED`). The server rejects with 409 and makes no change.
- **404 = not visible (tenant isolation).** A meeting/session in another org, or
  a HOST addressing another host's meeting, is `NOT_FOUND` — indistinguishable
  from nonexistent (the FR-010 pattern from 001).

## Frontend mapping (stack reference)

- `403 NOT_ADMITTED` → "You have not been admitted yet" (send the participant
  back to the lobby waiting view; admission is 003's authority).
- `403 PERMISSION_DENIED` (mode) → disable/hide the mode control for non-hosts
  (the generated RBAC table hides UI; the server still authorizes — never
  authorize in the client).
- `409 MEDIA_CAPACITY_REACHED` → "This session is full" capacity notice.
- `409 INVALID_MEDIA_STATE` → reconcile by refetching room state (the socket/REST
  truth); typically a stale client action.
- `403 INVALID_TOKEN` / `TOKEN_EXPIRED` → re-mint the media credential (renew) or
  re-run the join flow.

## Audit linkage

| Refusal | Audit action | Actor / target |
|---|---|---|
| `NOT_ADMITTED`, `MEDIA_CAPACITY_REACHED`, `MEETING_ENDED` on mint | `media.access_refused` | participant/guest → room (reason in `newValue`) |
| `PERMISSION_DENIED` on mode change | `media.mode_change_denied` | participant → room (attempted mode in `newValue`) |
| successful mint | `media.credential_issued` | participant/guest → room |
| successful mode change | `media.mode_changed` | host → room (old→new) |

Routine self-actions (`PATCH /self`, leave) and renewals emit **no** audit event
(telemetry only — C8).
