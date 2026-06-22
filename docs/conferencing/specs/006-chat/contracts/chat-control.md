# Contract: Chat control — policy, pin, moderation (feature 006 — US2, US4, US7)

Public `@Public()` host/participant surface under `/session`; the `meeting_host` /
`guest_session` token is verified **in-handler**. Host-only controls re-check the
host signal server-side (default-deny — a non-host attempt is `403` + recorded,
never relying on the UI to hide the control). All host-level room state
(announce/private policy, pin) is **last-write-wins** under concurrent co-hosts
(FR-028), mirroring 004's room mode and 005's spotlight. Every action here is
**trust-relevant** and recorded through `AuditRecorder` (Article XIV).

---

## `PUT /session/:meetingId/chat/policy` — set announce/private policy (US2, FR-007/FR-011)

Host sets the room's chat-control policy: who may announce, and the two
host-governed private toggles. Recorded `chat.policy_changed` with before/after;
subsequent sends are governed by the new policy; already-delivered messages are
unaffected (FR-011).

**Request** (`SetChatPolicyDto`):

| Field | Type | Rules |
|---|---|---|
| `sessionToken` | `string` | required; **host** token (else `403 CHAT_PERMISSION_DENIED`, recorded) |
| `announceMode` | `"HOST_ONLY" \| "HOST_AND_ASSISTANT"?` | optional; omitted = unchanged |
| `allowHostParticipantPrivate` | `boolean?` | optional; host↔participant private on/off |
| `allowAssistantParticipantPrivate` | `boolean?` | optional; assistant↔participant private on/off |

**Response** `200` (`ChatPolicyDto`): the effective policy + `changedByActor`,
`changedAt`, `correlationId`.

**Errors**: `403 INVALID_TOKEN` | `CHAT_PERMISSION_DENIED` (non-host, recorded);
`404 NOT_FOUND`; `409 MEDIA_SESSION_NOT_ACTIVE` / terminal meeting.

---

## `POST /session/:meetingId/chat/pin` — pin a message (US4, FR-014)

Host (or a permitted role) pins a message so it stays prominently visible to the
intended audience for the session (LWW: a second pin replaces the prior). Recorded
`chat.pinned` with before/after (the prior pinned id → the new). The target must be
an `ACTIVE` message (cannot pin a tombstone).

**Request** (`PinMessageDto`): `{ sessionToken, messageId }`.

**Response** `200` (`ChatPolicyDto`) with the new `pinnedMessageId`.

**Errors**: `403 INVALID_TOKEN` | `PIN_NOT_PERMITTED` (non-host, recorded);
`404 NOT_FOUND` (message not in this room);
`409 INVALID_CHAT_STATE` (target already tombstoned) / `MEDIA_SESSION_NOT_ACTIVE`.

## `DELETE /session/:meetingId/chat/pin` — unpin (US4, FR-014)

Host clears the room pin. Recorded `chat.unpinned` (before/after). Idempotent
(unpin when nothing pinned → no-op).

**Request** (`UnpinMessageDto`): `{ sessionToken }`. **Response** `200`
(`ChatPolicyDto`) with `pinnedMessageId: null`.

**Errors**: `403 INVALID_TOKEN` | `PIN_NOT_PERMITTED`; `404 NOT_FOUND`.

> When a pinned message is later tombstoned (moderation or retention), the pin is
> **cleared in the same transaction** (FR-014) and a `chat.unpinned` is recorded —
> no stale pinned content.

---

## `POST /session/:meetingId/chat/messages/:messageId/delete` — moderation delete (US7, FR-020)

A **permitted role** (host; assistant/admin per policy; the **author** for their
own message if policy permits) deletes a message. The deletion **tombstones** it
(body + `fileRef` cleared; metadata retained — FR-018) and is recorded
`chat.message_deleted` with actor/target/time/reason. A non-permitted attempt to
delete **another's** message → `403 DELETE_NOT_PERMITTED` + recorded
`chat.delete_denied` (default-deny). Even an admin "hard" delete **tombstones**, never
erases (FR-018/SC-009). Idempotent (re-delete of a tombstone → no-op).

**Request** (`DeleteMessageDto`):

| Field | Type | Rules |
|---|---|---|
| `sessionToken` | `string` | required |
| `reason` | `string?` | optional moderation reason (recorded; PII-free) |
| `hard` | `boolean?` | admin-only; `true` ⇒ `ADMIN_HARD` deletion reason — **still tombstones** (never erases the record) |

**Response** `200` (`ChatMessageDto`) with `state: "TOMBSTONED"`, `body: null`,
`fileRef: null`, and `deletionReason` / `deletedByActor` / `deletedAt`.

**Errors**: `403 INVALID_TOKEN` | `DELETE_NOT_PERMITTED` (recorded);
`404 NOT_FOUND` (message not in this room / cross-org);
`409 MEDIA_SESSION_NOT_ACTIVE`.

> Manual moderation only at MVP/V1 — **no** automated profanity/PII detection
> ships (FR-021). The record model accommodates an assisted layer later (a future
> automated actor is another `actorType`/reason — no reshape, FR-031).

---

## `GET /session/:meetingId/chat/staff` — canned messages & compliance prompts (US4, FR-015)

Read the vertical-aware **canned message** set and **compliance prompt** set the
template/consent seam supplies (011/012), so staff can send one with a single
action (the send itself is `POST .../chat/messages` or `.../announcements` /
`.../private` carrying the chosen content). Absent any supplied set, returns empty
arrays (safe default — no canned set / no preloaded prompts, FR-015). Available to
staff tokens (host/assistant); a participant token gets empty sets.

**Request**: `Authorization: Bearer <sessionToken>`.

**Response** `200` (`ChatStaffConfigDto`):

```jsonc
{
  "cannedMessages": [ { "id": "…", "label": "…", "body": "…", "scope": "ROOM|ANNOUNCEMENT" } ],
  "compliancePrompts": [ { "id": "…", "label": "…", "body": "Please confirm consent to proceed", "scope": "ANNOUNCEMENT" } ]
}
```

The prompt **content** comes from the seam; sending it records an ordinary message
(FR-015) — this feature **does not capture consent** (012 owns acceptance, C8).

**Errors**: `403 INVALID_TOKEN`; `404 NOT_FOUND`.
