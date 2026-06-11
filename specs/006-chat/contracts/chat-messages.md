# Contract: Chat messages & history (feature 006 — US1, US2, US3, US5)

Public `@Public()` participant/host surface under `/session`; the `guest_session` /
`meeting_host` token is verified **in-handler** (the 004/005 pattern, never
`@OrgScoped`). The actor (author) is resolved from the token. All writes are
**server-authoritative**: the message is authorized + persisted, then the committed
delta is re-emitted on the socket (a fast path; the REST history read is the truth —
[chat-realtime.md](./chat-realtime.md)).

All DTO field types are explicit via `@ApiProperty({ type })` (tsx/esbuild emit no
decorator metadata — repo gotcha).

---

## `POST /session/:meetingId/chat/messages` — post a room message (US1)

Post a plain-text message (optionally carrying a file reference) to the **room
channel**. Delivered to other connected participants in real time and added to
history, attributed to the author with a timestamp. **Not** an audit event — an
ordinary room message is *history* (FR-027). Independent of the media plane (FR-003).

**Request** (`PostRoomMessageDto`):

| Field | Type | Rules |
|---|---|---|
| `sessionToken` | `string` | required; the 002 session token (host/guest) |
| `body` | `string` | required if no `fileRef`; trimmed-non-empty; ≤ `CHAT_MESSAGE_MAX_CHARS` (default 4000). Empty/over-length → `400 VALIDATION_FAILED`, nothing posted (FR-004) |
| `fileRef` | `string?` | optional opaque reference to a file owned by 010 (R6); chat stores only the reference |

**Response** `201` (`ChatMessageDto`):

```jsonc
{
  "id": "uuid",
  "scope": "ROOM",
  "author": { "resolvedIdentityKey": "guest:…|acct:…", "displayName": "…", "role": "PARTICIPANT|ASSISTANT|HOST" },
  "body": "…",
  "fileRef": null,
  "state": "ACTIVE",
  "createdAt": "ISO-8601",
  "correlationId": "…"
}
```

**Errors**: `400 VALIDATION_FAILED` (empty/over-length/no body+no ref);
`403 INVALID_TOKEN`; `404 NOT_FOUND` (wrong-meeting/cross-org token);
`409 MEDIA_SESSION_NOT_ACTIVE` (room not live), `MEETING_ENDED` / `MEETING_CANCELLED`.

---

## `POST /session/:meetingId/chat/announcements` — post an announcement (US2)

Post an **announcement** to **all current participants**, visually distinct, in
history. **Default-deny**: only a role permitted by `ChatPolicy.announceMode`
(safe default host-only, FR-007). A non-permitted attempt → `403
ANNOUNCE_NOT_PERMITTED` + recorded `chat.announce_denied` (FR-006). A successful
announcement is recorded `chat.announcement` (FR-005).

**Request** (`PostAnnouncementDto`): `{ sessionToken, body }` — `body` rules as
above (an announcement carries no `fileRef` at MVP).

**Response** `201` (`ChatMessageDto`) with `scope: "ANNOUNCEMENT"`.

**Errors**: `400 VALIDATION_FAILED`; `403 INVALID_TOKEN` |
`ANNOUNCE_NOT_PERMITTED` (recorded); `404 NOT_FOUND`;
`409 MEDIA_SESSION_NOT_ACTIVE` / `MEETING_ENDED` / `MEETING_CANCELLED`.

---

## `POST /session/:meetingId/chat/private` — send a private message (US3)

Send a **private** message to one or more specific participants. **Default-deny on
the role-pair matrix** (R2/FR-008): host↔assistant always; host↔participant &
assistant↔participant per host policy; **participant↔participant denied by
default**. Delivered only to the sender + recipient(s); a non-party never sees it.
A forbidden pair → `403 PRIVATE_NOT_PERMITTED` + recorded `chat.private_denied`,
nothing delivered (FR-009). A successful send is recorded `chat.private_message`
(scope + parties, **not** the body — FR-010).

**Request** (`PostPrivateMessageDto`):

| Field | Type | Rules |
|---|---|---|
| `sessionToken` | `string` | required |
| `recipientParticipantIds` | `string[]` | required; ≥1 `ParticipantMediaState.id` in this room; each must form a permitted pair with the sender, else the whole send is refused (no partial delivery) |
| `body` | `string` | required if no `fileRef`; rules as above |
| `fileRef` | `string?` | optional 010 reference |

**Response** `201` (`ChatMessageDto`) with `scope: "PRIVATE"` and a `recipients`
array (`{ resolvedIdentityKey, role }[]`, the parties).

**Errors**: `400 VALIDATION_FAILED` (empty/over-length/no recipients);
`403 INVALID_TOKEN` | `PRIVATE_NOT_PERMITTED` (recorded);
`404 NOT_FOUND` (recipient not in this room / cross-org);
`409 MEDIA_SESSION_NOT_ACTIVE` / terminal meeting.

---

## `GET /session/:meetingId/chat` — read authoritative chat history (US1, US2, US3, US5)

Retrieve the room's message history **authoritatively** (the REST fallback over the
live channel — FR-002). Returns, **scoped to the caller's visibility**: ROOM +
ANNOUNCEMENT messages the room can see, **plus** the PRIVATE messages the caller is
a party to (server-side scope, never client filtering — FR-012/SC-005). Tombstoned
messages are returned as **deleted** (state `TOMBSTONED`, no `body`/`fileRef`, with
metadata) so a viewer sees "a message existed here, now deleted" (FR-018). Auth via
`Authorization: Bearer <sessionToken>` (the 004 room-read pattern). Cursor-paged.

**Query**: `?scope=room|announcement|private` (optional filter; default = all
visible), `?before=<ISO|messageId>` (cursor), `?limit=<1..100>` (default 50).

**Response** `200` (`ChatHistoryDto`):

```jsonc
{
  "meetingId": "uuid",
  "pinnedMessageId": "uuid|null",
  "policy": { "announceMode": "HOST_ONLY", "allowHostParticipantPrivate": false, "allowAssistantParticipantPrivate": false },
  "canAnnounce": true,
  "messages": [ /* ChatMessageDto, oldest→newest within the page; tombstoned shown as deleted */ ],
  "nextBefore": "cursor|null"
}
```

A `TOMBSTONED` `ChatMessageDto` has `state: "TOMBSTONED"`, `body: null`,
`fileRef: null`, and retains `author`, `scope`, `createdAt`, and (if private) the
`recipients` parties.

**Errors**: `403 INVALID_TOKEN`; `404 NOT_FOUND` (wrong-meeting/cross-org).

---

## Validation & discipline (FR-004, R11)

- Plain text + optional file reference only; no inline binary/embeds.
- Empty (after trim) or over-length → `400`, **nothing posted or recorded** as a
  message.
- **No edit endpoint** — a correction is a new message; removal is tombstoned
  (append-friendly history, C9). There is intentionally no `PATCH` on a message.
- Body length is env-bounded (`CHAT_MESSAGE_MAX_CHARS`); the bound is enforced by
  the class-validator DTO (global ValidationPipe whitelist + forbidNonWhitelisted).
