# Contract: Typed error codes (feature 006)

The global filter renders every `AppException` as the binding envelope:

```json
{ "statusCode": 0, "code": "STRING", "message": "STRING", "correlationId": "STRING", "details": {} }
```

Clients branch on `code`, never on `message` (Article XI). New codes below are
**added to** `apps/api/src/common/error-codes.ts` (`ERROR_CODES`) — the additive
pattern features 002–005 used. Reused codes (`INVALID_TOKEN`, `PERMISSION_DENIED`,
`NOT_FOUND`, `VALIDATION_FAILED`, `MEDIA_SESSION_NOT_ACTIVE`, `MEETING_ENDED`,
`MEETING_CANCELLED`) keep their existing meaning.

## New codes (feature 006)

| Code | Status | Meaning | FR / spec |
|---|---|---|---|
| `ANNOUNCE_NOT_PERMITTED` | 403 | The caller is not permitted to post an announcement (default-deny; `ChatPolicy.announceMode`). **Recorded** `chat.announce_denied`. No broadcast. | FR-005/FR-006, US2-AS3, SC-003 |
| `PRIVATE_NOT_PERMITTED` | 403 | A private send violates the role-pair matrix (incl. participant↔participant by default, or a host-governed pair that policy disallows). **Recorded** `chat.private_denied`. Nothing delivered. | FR-008/FR-009, US3-AS3, SC-004 |
| `CHAT_PERMISSION_DENIED` | 403 | A host-only chat-control action (set policy) attempted by a non-host. **Recorded** `chat.policy_changed`-denied path. State unchanged. | FR-007/FR-011, US2 |
| `PIN_NOT_PERMITTED` | 403 | A non-permitted role attempted to pin/unpin. **Recorded**. Pin unchanged. | FR-014, US4 |
| `DELETE_NOT_PERMITTED` | 403 | A non-permitted participant attempted to delete another's message (default-deny). **Recorded** `chat.delete_denied`. Message unchanged. | FR-020, US7-AS3, SC-010 |
| `INVALID_CHAT_STATE` | 409 | An action incompatible with the current chat state (e.g. pin a tombstoned message; an internal chat-state inconsistency). No state change. | FR-014/FR-028 |

`chat:export` denial uses the existing **`PERMISSION_DENIED`** (403) — it is an
RBAC permission check on the `@OrgScoped` staff surface. Because the
`@RequirePermission('chat:export')` guard short-circuits **before** the controller
handler runs, the denial is recorded by that guard's standard **`access.denied`**
audit event (carrying the attempted `chat:export` permission, actor, target,
timestamp, correlation id) — the established feature-001/002 convention for an
RBAC-guard refusal — not a chat-specific `*_denied` event (chat-export.md).

## 403 vs 409 discipline (Articles VI, XII)

- **403 = authorization / default-deny refusal.** The caller is not *allowed* to do
  this now: not permitted to announce (`ANNOUNCE_NOT_PERMITTED`), forbidden private
  pair (`PRIVATE_NOT_PERMITTED`), not a host (`CHAT_PERMISSION_DENIED` /
  `PIN_NOT_PERMITTED`), not permitted to moderate (`DELETE_NOT_PERMITTED`), no
  export permission (`PERMISSION_DENIED`), or a bad token (`INVALID_TOKEN`).
  **403s on trust-relevant chat actions are audited**: the in-handler service
  denials (announce/private/pin/delete) emit the `chat.*_denied` events, and the
  guard-enforced export denial emits the guard's standard `access.denied` event
  (the feature-001/002 convention) — either way the refusal is provable. A bare
  `INVALID_TOKEN` is not audited.
- **409 = invalid state transition (never silently coerced).** The request is
  well-formed and authorized but conflicts with current state: pin a tombstone
  (`INVALID_CHAT_STATE`), or a terminal/inactive room (`MEDIA_SESSION_NOT_ACTIVE`,
  `MEETING_ENDED`, `MEETING_CANCELLED`). The server rejects with 409 and makes no
  change. A **re-delete of a tombstoned message is an idempotent no-op** (returns
  the already-tombstoned message, not a 409 — the second deletion is a safe retry,
  Article XII).
- **404 = not visible (tenant isolation).** A meeting/session in another org, a
  HOST/auditor addressing another org's session, a recipient/message id not in this
  room, or a private conversation the caller is not a party to → `NOT_FOUND` /
  not surfaced — indistinguishable from nonexistent (Article VII / the 004 pattern).
- **400 = malformed input.** Empty/over-length body, missing body and fileRef,
  empty recipient list → `VALIDATION_FAILED`; **nothing is posted or recorded as a
  message** (FR-004).

## Frontend mapping (stack reference)

- `403 ANNOUNCE_NOT_PERMITTED` → hide/disable the "Announce" affordance for
  non-permitted roles (the server `canAnnounce` flag drives this). The client never
  authorizes — the server re-checks on send.
- `403 PRIVATE_NOT_PERMITTED` → the recipient was not a permitted pair; the client
  should only offer DM affordances for permitted pairs (derived from policy +
  roles), but the server is authoritative.
- `403 CHAT_PERMISSION_DENIED` / `PIN_NOT_PERMITTED` → hide host-only controls for
  non-hosts (RBAC/host-check hides UI; the server still authorizes).
- `403 DELETE_NOT_PERMITTED` → hide the delete affordance on others' messages for
  non-moderators.
- `403 PERMISSION_DENIED` on export → the user lacks the compliance role; the export
  affordance is shown only to Owner/Admin/Auditor.
- `409 INVALID_CHAT_STATE` / `MEDIA_SESSION_NOT_ACTIVE` → reconcile by refetching
  history/state; typically a stale client action.
- `400 VALIDATION_FAILED` → inline compose error (empty/too-long); nothing sent.

## Audit linkage

| Refusal / action | Audit action | Actor / target |
|---|---|---|
| `ANNOUNCE_NOT_PERMITTED` | `chat.announce_denied` | participant/guest → room (reason in `newValue`) |
| successful announcement | `chat.announcement` | host → room |
| `PRIVATE_NOT_PERMITTED` | `chat.private_denied` | sender → room (pair/reason in `newValue`, **not** body) |
| successful private send | `chat.private_message` | sender → recipients (scope + parties, **not** body) |
| policy change / denied | `chat.policy_changed` | host → room (before/after) |
| pin / unpin | `chat.pinned` / `chat.unpinned` | host → room (before/after) |
| moderation delete / denied | `chat.message_deleted` / `chat.delete_denied` | moderator → message |
| scheduled retention delete | `chat.retention_deleted` | **system** → message (policy applied in `newValue`) |
| successful export | `chat.exported` | compliance role → session |
| **denied** export | `access.denied` (the RBAC guard's standard event, **not** a chat-specific code) | actor → attempted `chat:export` |

An **ordinary room message being posted is NOT audited** — ordinary messages are
*history* (subject to retention), not audit (FR-027, the 004 audit-vs-operational
split). The private *fact/scope* is audited; the private *body* is never written to
an audit event.
