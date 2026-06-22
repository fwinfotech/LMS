# Contract: Chat real-time events (feature 006 — `/session` socket.io, push-only)

Chat reuses the **existing `/session` socket.io gateway** (feature 004,
env-gated by `SESSION_REALTIME_ENABLED`) — a second gateway is **not** introduced
(research R1/R7). The chat events below are **added to** that gateway and to the
`SessionRealtimePort` (extended with chat push methods, exactly as 005 added the
share events). socket.io is outside the OpenAPI HTTP contract, so this file is the
contract (the 003/004/005 convention).

**Push-only.** The gateway carries **no chat mutations** — every authoritative
write is a REST endpoint ([chat-messages.md](./chat-messages.md),
[chat-control.md](./chat-control.md)) that commits and then **re-emits the committed
delta** here. A message is authoritative only once persisted; the socket frame is a
fast path; history is always retrievable over REST (FR-002/FR-028). Clients treat
these events as **cache-invalidation / append signals** and reconcile against the
REST history by message id (no duplicate/loss on reconnect — SC-002).

In tests the port is bound to a **recording in-memory adapter**; the suite never
opens a socket (the 004/005 approach).

## Socket rooms (server-side scope — never client filtering)

| Room | Joined by | Carries |
|---|---|---|
| `session:<meetingId>` | every connected participant (existing 004 room) | room messages, announcements, control-state deltas, deletions |
| `session:<meetingId>:staff` | staff (host/owner/admin — existing 004 staff room) | (reuse) staff-only signals if any |
| `session:<meetingId>:id:<resolvedIdentityKey>` | **NEW** — each socket joins its own identity room on handshake | **private** message frames (emitted only to the sender's + recipient's identity rooms) |

The per-identity room makes private delivery a **server-side** scope: a non-party
never receives the frame (FR-008/SC-005), not a client that filters.

## Events (server → client; push-only)

| Event | Room | Payload | Trigger / FR |
|---|---|---|---|
| `chat:message` | `session:<meetingId>` | `ChatMessageDto` (scope ROOM) | a room message was posted (FR-001) |
| `chat:announcement` | `session:<meetingId>` | `ChatMessageDto` (scope ANNOUNCEMENT) | an announcement was posted (FR-005) |
| `chat:private` | sender + recipient identity rooms only | `ChatMessageDto` (scope PRIVATE, with `recipients`) | a private message was sent to the parties (FR-008) |
| `chat:state` | `session:<meetingId>` | `ChatPolicyDto` (announce/private policy + `pinnedMessageId`) | the host changed policy or pin/unpin (FR-011/FR-014/FR-028) |
| `chat:deleted` | `session:<meetingId>` (+ identity rooms for a private) | `{ messageId, state: "TOMBSTONED", scope, deletedByActor, deletedAt }` | a message was tombstoned (moderation **or** retention — FR-018) |

`SessionRealtimePort` gains: `chatMessage`, `chatAnnouncement`, `chatPrivate`,
`chatState`, `chatDeleted` (the `MediaGateway` and `NoopSessionRealtimeAdapter` are
extended to implement them, the 005 pattern).

## Handshake (reuse 004; one addition)

The existing `/session` handshake resolves the principal (member/host/guest) and
joins `session:<meetingId>` (+ staff). **Addition (006)**: on a resolved principal
the socket also joins its **own identity room** `session:<meetingId>:id:<key>` so it
receives private frames addressed to it. A failed verify or a guest/host addressing
another meeting/org is disconnected (default-deny, the 004 behavior). No chat
mutation is accepted over the socket.

## Delivery vs history reconciliation (FR-002, SC-002)

- A connected participant always has the **REST** `GET /session/:meetingId/chat`
  as the authoritative history (the fallback). The socket events are a fast path.
- On (re)connect the client refetches history and **reconciles by message id**;
  a `chat:message` for a message already in the cache is a no-op (no duplicate),
  and a message that arrived only over REST is never lost.
- A `chat:deleted` for a message not yet in the cache is reconciled on the next
  history read (the tombstone is authoritative server-side).

## Retention deletion over the socket

The **server-side retention sweeper** (Article X, research R3) tombstones due
messages and emits `chat:deleted` for each via the same port, so connected viewers
see the content vanish in real time; a disconnected viewer sees it on the next
history read. The retention deletion is attributed to `SYSTEM` and recorded
`chat.retention_deleted` (it is **not** a socket-driven action — the socket only
broadcasts the committed result).
