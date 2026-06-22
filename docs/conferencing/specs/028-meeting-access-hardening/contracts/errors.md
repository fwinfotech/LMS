# Errors — Meeting Access Hardening (028)

Every error is the shared envelope `{ statusCode, code, message, correlationId }` (the `AppException` shape). Clients branch on `code`, never the message.

## Added by 028 (`apps/api/src/common/error-codes.ts`)

| Code | HTTP | Surface | Meaning |
| --- | --- | --- | --- |
| `PASSCODE_INVALID` | 403 | `/join/participant`, `/join/host` | A join presented a wrong/missing per-meeting passcode on a gated link (FR-002, default-deny). Recorded `meeting_access.passcode_refused`. |
| `PASSCODE_TOO_SHORT` | 422 | `POST …/access/passcode` | The raw passcode is shorter than `MEETING_PASSCODE_MIN_LEN` (default 6). |
| `LINK_BINDING_VIOLATION` | 403 | `/join/participant`, `/join/host` | A 2nd distinct identity attempted to redeem a bound link (FR-003, anti-impostor). Recorded `meeting_access.binding_violation`. |
| `REPROOF_REQUIRED` | 403 | `/lobby/arrivals` (reconnect) | A reconnecting guest on a reproof-required link supplied a missing/invalid proof (FR-004, no bypass). Recorded `meeting_access.reproof_refused`. |
| `HOST_ROLE_DENIED` | 403 | `/session/:meetingId/host/promote`, `/transfer` | A non-primary-host attempted to promote/transfer (FR-005, default-deny). Recorded `meeting_access.host_grant_denied`. |
| `HOST_GRANT_CONFLICT` | 409 | `/session/:meetingId/host/transfer` | Re-transferring an already-superseded host grant (FR-005, invalid transition / lost the conditional-update race). |
| `MEETING_INVITEE_NOT_FOUND` | 404 | `DELETE …/access/invitees/:id` | Unknown invitee id OR another org's / not the host's meeting (indistinguishable — tenant isolation). |
| `MEETING_PASSCODE_NOT_FOUND` | 404 | `DELETE …/access/passcode` | No active passcode to revoke for this meeting. |
| `INVITEE_LABEL_TAKEN` | 409 | `POST …/access/invitees` | An invitee with this label already exists for the meeting (`@@unique([meetingId, label])`, P2002 caught). |

## Reused

| Code | HTTP | Why |
| --- | --- | --- |
| `NOT_FOUND` | 404 | A foreign `:orgId`/`:meetingId`, or a HOST acting on a meeting they do not host, or an in-call token whose meeting ≠ `:meetingId`, or a grantee who is not a live participant (tenant isolation, indistinguishable from nonexistent — Article VII). |
| `PERMISSION_DENIED` | 403 | The RBAC `PermissionsGuard` denies an admin actor lacking `meeting:update`/`meeting:read`. |
| `INVALID_TOKEN` | 403 | The in-call host-grant token is unverifiable / its org claim mismatches the stored row. |
| `ROOM_LOCKED` | 409 | The UNCHANGED 003 lock check, which runs BEFORE the 028 re-proof gate — a locked room refuses a reconnect regardless of a valid proof (SC-002, no bypass). |
| `VALIDATION_FAILED` | 400 | The global `ValidationPipe` rejected a malformed body (whitelist + forbidNonWhitelisted). |

## Default-deny posture

- Admin plane: a non-`@Public` route with no granted permission → 403 (the guard mechanism).
- In-call plane: anyone who is not the current primary host → `403 HOST_ROLE_DENIED` (recorded).
- Gates: a passcode gate with no/wrong passcode, a bound link redeemed by a second identity, and a reproof-required reconnect with no/invalid proof all REFUSE then RECORD — the refusal is the security-relevant audit signal.
