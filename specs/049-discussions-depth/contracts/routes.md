# Contracts: Discussions Depth — REST routes

**Feature ID:** `049-discussions-depth` · OpenAPI 3.1 tags: `discussions`, `direct-messages`,
`moderation`

> Extends 022's `discussions` controller (`GET/POST /v1/courses/:courseId/threads` and
> `.../threads/:threadId/posts` are **unchanged in shape** but gain a reply parent, edit/delete, and
> **cursor pagination** in place of the old hard `take` cap). Adds the private inbox (`direct-messages`),
> moderation/report actions, and the per-org settings read. All routes are under `/v1`, behind
> `JwtAuthGuard`; the organization and actor come from `@CurrentUser()` `Principal` — **no recipient/
> actor id is ever a path or query param** (that is what enforces isolation, Art. IV/V). Regenerate
> `@repo/api-client` on change.

## Pagination convention (D3, FR-003)

List routes take `?limit=<1..100, default 50>&cursor=<opaque>` and return
`{ items: [...], nextCursor: string | null }`. The cursor is base64 of `{ createdAt, id }`; keyset
order is `(createdAt, id)`. A `null` `nextCursor` means the end. There is **no silent cap** — every item
is reachable across successive pages (SC-001).

## Course discussions (threads & nested replies)

### `GET /v1/courses/:courseId/threads`
List a course's threads, newest-first, **cursor-paginated** (replaces 022's `take: 100`).

- **Auth:** course participant (owner / org-admin / enrolled), via `assertParticipant`.
- **200:** `{ items: ThreadSummary[], nextCursor }`.
- **Errors:** `401`; `403` not a participant (`ForbiddenError`); `404` course not found.

### `POST /v1/courses/:courseId/threads`
Create a thread + its opening post (unchanged from 022; announcement kind staff-only).

- **`Idempotency-Key`:** required (non-idempotent create; new in 049 per Art. X).
- **201:** `{ id, title, kind }`.
- **Errors:** `401`; `403` non-staff announcement; `404` course; `422` title/body length.

### `GET /v1/courses/:courseId/threads/:threadId/posts`
Return the thread as a **nested, paged tree** (top-level oldest-first; replies nested under their
parent), replacing 022's flat `take: 500`. Hidden/removed posts render as tombstones for ordinary
members while preserving children (FR-001/FR-008/FR-010).

- **200:** `{ items: PostNode[], nextCursor }` where `PostNode = { id, authorId, body|tombstone,
  parentPostId, depth, editedAt, state, createdAt, replies: PostNode[] }`.
- **Errors:** `401`; `403` not a participant; `404` thread.

### `POST /v1/courses/:courseId/threads/:threadId/posts`
Add a post or a **reply** to a specific post. `parentPostId` (optional) nests the reply; depth is capped
server-side (re-parented at the cap, FR-002). Mentions in the body are parsed and notified (FR-012);
the parent author is notified (FR-013) — all via the outbox.

- **`Idempotency-Key`:** required (non-idempotent create).
- **Request body:** `{ body: string (≤10000), parentPostId?: string }`.
- **201:** `{ id, depth, parentPostId }`.
- **Errors:** `401`; `403` not a participant; `404` thread or `parentPostId` not in this thread; `422`
  body length.

### `PATCH /v1/courses/:courseId/posts/:postId`
Author edits their own post **within the edit window** (default 15 min, FR-010).

- **Auth:** the post's author only.
- **Request body:** `{ body: string (≤10000) }`.
- **200:** `{ id, editedAt }`.
- **Errors:** `401`; `403` not the author (`ForbiddenError`); `404` post; `409` edit window closed
  (`EditWindowClosedError`); `422` body length.

### `DELETE /v1/courses/:courseId/posts/:postId`
Author deletes their own post at any time — tombstoned, children preserved (FR-010).

- **204:** removed (`removedAt` set; structure kept). Writes an `AuditRecord`.
- **Errors:** `401`; `403` not the author; `404` post.

## Direct messages (private inbox)

### `GET /v1/direct-messages`
The actor's inbox: conversations newest-first, **cursor-paginated** (FR-006).

- **200:** `{ items: InboxItem[], nextCursor }` where
  `InboxItem = { conversationId, otherParticipantId, lastMessage, lastMessageAt, unread: boolean }`.
- **Errors:** `401`.

### `GET /v1/direct-messages/unread-count`
The actor's total unread-conversation count (FR-006).

- **200:** `{ count: number }`. **Errors:** `401`.

### `POST /v1/direct-messages`
Send a direct message to a permitted member; creates or continues the one-to-one conversation
(FR-004/FR-007). Contactability is evaluated **server-side on every send**, fail-closed (INV-6). The
recipient is notified via the outbox (FR-013).

- **`Idempotency-Key`:** required (non-idempotent send).
- **Request body:** `{ recipientId: string, body: string (≤10000) }`.
- **201:** `{ conversationId, messageId }`.
- **Errors:** `401`; `403` not permitted to contact this member
  (`DmNotPermittedError`) — **no conversation/message created**; `404` recipient not in org; `422` body
  length.

### `GET /v1/direct-messages/:conversationId/messages`
Read a conversation's messages, **cursor-paginated** (FR-005). Only the two participants (or an
org-admin under policy) may read.

- **200:** `{ items: DirectMessageNode[], nextCursor }`.
- **Errors:** `401`; `403` not a participant (`ForbiddenError`); `404` conversation.

### `POST /v1/direct-messages/:conversationId/read`
Mark the conversation read up to its latest message — **idempotent** (FR-006).

- **204:** `lastReadAt` advanced (re-calling is a no-op).
- **Errors:** `401`; `403` not a participant; `404` conversation.

### `PATCH /v1/direct-messages/messages/:messageId` · `DELETE /v1/direct-messages/messages/:messageId`
Author edits (within the window, 409 once closed) / deletes (tombstone) their own message (FR-010).
Same typed errors as the post edit/delete above.

## Moderation & reporting

### `POST /v1/moderation/:targetType/:targetId/hide` · `.../remove` · `.../restore`
A moderator hides, removes, or restores a `post` or `direct_message` (FR-008/FR-009/FR-016). Original
content is retained; a `ModerationAction` + an append-only `AuditRecord` are written.

- **Auth:** moderator for the target — owning instructor / org-admin for a course post; org-admin only
  for a direct message (D9). Resource-scoped in the application layer (Art. V).
- **`Idempotency-Key`:** required (non-idempotent state change).
- **Request body:** `{ reason?: string (≤1000) }`.
- **204:** applied. Hide/remove tombstone the item for ordinary members; restore re-shows it.
- **Errors:** `401`; `403` not a moderator (`ForbiddenError`); `404` target; `409` invalid transition
  (e.g. restore an item that is not hidden/removed).

### `POST /v1/moderation/reports`
Any member reports a `post` or `direct_message` (FR-011). Deduped per `(reporter, item)`.

- **Request body:** `{ targetType: "post"|"direct_message", targetId: string, reason: string (≤1000) }`.
- **`Idempotency-Key`:** required.
- **201:** `{ id, status: "open" }`. A repeat report by the same member for the same item is a no-op
  (returns the existing report; INV-9).
- **Errors:** `401`; `403` cannot see the target; `404` target; `422` reason length.

### `GET /v1/moderation/reports`
A moderator lists open reports for content they moderate (FR-011), cursor-paginated.

- **Auth:** moderator. **200:** `{ items: ReportSummary[], nextCursor }`. **Errors:** `401`; `403`.

### `POST /v1/moderation/reports/:reportId/resolve`
A moderator resolves or dismisses a report (FR-016); writes an `AuditRecord`.

- **Request body:** `{ outcome: "resolved"|"dismissed" }`.
- **204:** updated. **Errors:** `401`; `403`; `404`; `409` already resolved.

## Settings

### `GET /v1/courses/:courseId/discussions/settings`
Return the effective per-org discussion policy (`maxReplyDepth`, `dmScope`, `editWindowMinutes`),
falling back to defaults when no row exists (D2). Read-only in this slice (admin write is a follow-up).

- **200:** `{ maxReplyDepth, dmScope, editWindowMinutes }`. **Errors:** `401`.

## Typed-error summary
- **401** — missing/invalid JWT.
- **403** — not a participant / not the author / not a moderator / DM not permitted
  (`ForbiddenError` family); a refused DM creates nothing.
- **404** — course/thread/post/conversation/message/report/target not found in the actor's tenant.
- **409** — edit window closed; invalid moderation transition; report already resolved; idempotency-key
  body mismatch.
- **422** — body/reason length, missing required field (`ValidationPipe`).

## Internal contracts (non-HTTP)

### Outbox events (Art. XIV — emitted, single subscriber owner is 033)
- **`DiscussionReplyAdded`** (`discussion.reply.added`), **`DiscussionUserMentioned`**
  (`discussion.user.mentioned`), **`DirectMessageSent`** (`discussion.dm.sent`) — appended via
  `appendToOutbox(tx, ev, { aggregateType, aggregateId, tenantId })` in the same write transaction;
  consumed by 033's `NotificationOutboxSubscriber` → category `discussion_social`. Payloads + source
  ids in `data-model.md` § Domain events.

### Application ports / services
- **`DiscussionsService`** (extended from 022) — `addPost`/`addReply` (depth-capped, mention-parsed),
  `listThreadTree` (paged), `editPost`/`deletePost`.
- **`DirectMessagesService`** — `send`, `listInbox`, `listMessages`, `markRead`, `unreadCount`,
  `editMessage`/`deleteMessage`.
- **`ModerationService`** — `hide`/`remove`/`restore`, `report`, `listReports`, `resolveReport`.
- **`DmContactabilityPolicy.canMessage(actor, targetId)`** — server-side eligibility per `dmScope`
  (default share-a-course via `EnrollmentsService`), fail-closed (D5/INV-6).
- **`DiscussionSettingsService.effective(tenantId)`** — resolves `maxReplyDepth`/`dmScope`/
  `editWindowMinutes` with defaults (D2).
- **`MentionParser.resolve(body, courseId, tenantId)`** — extracts `@handle` tokens, resolves to
  access-eligible participants only (D11/INV-11).
- **`AuditRecordPort.record(...)`** (`AUDIT_RECORD`) — append-only trail for moderation, author delete,
  report resolution (Art. II/IX).
- **`encodeCursor`/`decodeCursor`** — the shared keyset-cursor helper introduced by this slice (D3).

### Config
- Per-org policy is **data** (`discussion_settings`), not env. No new env vars; the outbox relay and
  worker subscriber are 003/033 infrastructure, reused unchanged.

## Deferred (not in this release)
- Admin **write** of `discussion_settings` (only the read is exposed here).
- Group (n-way) DMs, typing/read-receipt beyond `lastReadAt`, temporary mutes / rate-limits, a
  moderation-queue UI beyond list/resolve. (inferred)
- A `DiscussionPostHidden`/`Restored` outbox event (no downstream consumer yet).
