# Contract: Typed error codes (feature 005)

The global filter renders every `AppException` as the binding envelope:

```json
{ "statusCode": 0, "code": "STRING", "message": "STRING", "correlationId": "STRING", "details": {} }
```

Clients branch on `code`, never on `message` (Article XI). New codes below are
**added to** `apps/api/src/common/error-codes.ts` (`ERROR_CODES`) — the additive
pattern features 002/003/004 used. Reused codes (`INVALID_TOKEN`,
`PERMISSION_DENIED`, `NOT_FOUND`) keep their existing meaning. The 004 share-
relevant codes (`MEETING_ENDED`, `MEETING_CANCELLED`) are reused where a share is
attempted on a terminal meeting.

## New codes (feature 005)

| Code | Status | Meaning | FR / spec |
|---|---|---|---|
| `SHARE_NOT_PERMITTED` | 403 | The caller is not authorized to share now (default-deny) — start-share by a non-authorized participant, or a non-host stopping another's share. **Recorded** `screen_share.start_denied`. No share-publish grant issued. | FR-005/FR-006, US2-AS1, SC-002 |
| `SHARE_PERMISSION_DENIED` | 403 | A host-only permission action (set policy / grant / revoke / decide a request) attempted by a non-host, or a cancel attempted by a non-requester. **Recorded** `screen_share.permission_denied`. State unchanged. | FR-007/FR-011/FR-012, US2/US3 |
| `SHARE_SPOTLIGHT_DENIED` | 403 | A non-host attempted to set the room spotlight (default-deny). **Recorded** `screen_share.spotlight_denied`. Spotlight unchanged. | FR-019, US4-AS4, SC-006 |
| `ANOTHER_PARTICIPANT_SHARING` | 409 | A non-host start while another participant is sharing **and** the takeover policy is `refuse` — the room stays at the single prior share. **Recorded**. (A host start instead takes over.) | FR-014/FR-015, US6-AS2, SC-005 |
| `ALREADY_PERMITTED` | 409 | A request-to-share by a participant who already holds share permission — they do not need to request. | FR-013, US3-AS6 |
| `SHARE_REQUEST_PENDING` | 409 | A second request-to-share while the caller already has a pending request (no duplicate). | FR-010/FR-025 |
| `SHARE_REQUEST_NOT_PENDING` | 409 | A grant/deny/cancel on a request that was already decided or cancelled (invalid transition). No state change. | FR-011/FR-012/FR-025, US3-AS4 |
| `INVALID_SHARE_STATE` | 409 | An action incompatible with the current share state (e.g. revoke on a participant with no active grant; an internal share-state inconsistency). No state change. | FR-025 |
| `MEDIA_SESSION_NOT_ACTIVE` | 409 | A share start/stop/spotlight on a room whose `MediaSession` is not live (meeting ended/cancelled or no session yet) — sharing is meaningless. | FR-014, Edge Cases |

## 403 vs 409 discipline (Articles VI, XII)

- **403 = authorization/default-deny refusal.** The caller is not *allowed* to do
  this now: not permitted to share (`SHARE_NOT_PERMITTED`), not a host
  (`SHARE_PERMISSION_DENIED` / `SHARE_SPOTLIGHT_DENIED`), not the requester (cancel),
  or a bad token (`INVALID_TOKEN`). **403s on trust-relevant share actions are
  audited** (the `screen_share.*_denied` events); a bare `INVALID_TOKEN` is not.
- **409 = invalid state transition (never silently coerced).** The request is
  well-formed and authorized but conflicts with current state: another participant
  is sharing under a refuse policy (`ANOTHER_PARTICIPANT_SHARING`), already
  permitted/pending (`ALREADY_PERMITTED` / `SHARE_REQUEST_PENDING`), request not
  pending (`SHARE_REQUEST_NOT_PENDING`), incompatible share state
  (`INVALID_SHARE_STATE`), or a terminal session (`MEDIA_SESSION_NOT_ACTIVE`,
  `MEETING_ENDED`, `MEETING_CANCELLED`). The server rejects with 409 and makes no
  change.
- **404 = not visible (tenant isolation).** A meeting/session in another org, a
  HOST addressing another host's meeting, or a participant/request id not in this
  room is `NOT_FOUND` — indistinguishable from nonexistent (Article VII / the 004
  pattern).

## Frontend mapping (stack reference)

- `403 SHARE_NOT_PERMITTED` → hide/disable the "Share" affordance for unauthorized
  participants (the server `canShare` flag drives this); offer "Request to share"
  instead. The client never authorizes — the server re-checks on start.
- `403 SHARE_PERMISSION_DENIED` / `SHARE_SPOTLIGHT_DENIED` → hide the host-only
  controls for non-hosts (RBAC/host-check hides UI; the server still authorizes).
- `409 ANOTHER_PARTICIPANT_SHARING` → "Someone else is sharing" notice; offer
  request-to-share / wait.
- `409 ALREADY_PERMITTED` → the share affordance should already be enabled;
  reconcile by refetching share state.
- `409 SHARE_REQUEST_NOT_PENDING` → the request was already handled; refetch share
  state (the socket/REST truth).
- `409 INVALID_SHARE_STATE` / `MEDIA_SESSION_NOT_ACTIVE` → reconcile by refetching;
  typically a stale client action.

## Audit linkage

| Refusal / action | Audit action | Actor / target |
|---|---|---|
| `SHARE_NOT_PERMITTED` on start | `screen_share.start_denied` | participant/guest → room (reason in `newValue`) |
| `SHARE_PERMISSION_DENIED` on host action | `screen_share.permission_denied` | participant → room (attempted action in `newValue`) |
| `SHARE_SPOTLIGHT_DENIED` on spotlight | `screen_share.spotlight_denied` | participant → room (attempted target in `newValue`) |
| `ANOTHER_PARTICIPANT_SHARING` refuse | `screen_share.start_denied` | participant → room (reason `another_sharing`) |
| successful start | `screen_share.started` | presenter → room (contentType in `newValue`) |
| successful takeover | `screen_share.taken_over` + `screen_share.stopped` (prior) | presenter/host → room |
| successful stop | `screen_share.stopped` | presenter/host/system → room (endReason in `newValue`) |
| request / grant / deny / cancel | `screen_share.requested` / `request_granted` / `request_denied` / `request_cancelled` | requester or host → room |
| grant / revoke permission | `screen_share.permission_granted` / `permission_revoked` | host → participant |
| policy change | `screen_share.policy_changed` | host → room (before/after) |
| spotlight change | `screen_share.spotlight_changed` | host → room (before/after) |

Per-viewer **pin/unpin** emits **no** audit event (client-only telemetry — FR-030,
the 004 audit-vs-telemetry split).
