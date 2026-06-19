# Data Model: Discussions Depth — DM, Threads & Moderation

**Feature ID:** `049-discussions-depth` · plan: `specs/049-discussions-depth/plan.md`

> Extends the **built** 022 forum. `DiscussionThread` is **reused unchanged**; `DiscussionPost` is
> **extended** with reply-nesting, edit, and moderation columns. New aggregates: `DirectConversation` +
> `ConversationParticipant` + `DirectMessage` (private inbox), `ModerationAction`, `AbuseReport`, and a
> per-org `DiscussionSettings`. All tenant-scoped (Art. IV); soft-delete default on mutable content
> (Art. IX); moderation/edit/report resolutions write append-only `AuditRecord`s (Art. II/IX).

## Entities

### DiscussionPost (extended from 022)
A single contribution to a thread, now a node in a bounded reply tree with edit/moderation state.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | identity (existing) |
| `tenantId` | UUID | organization scope (existing); `tenant_id` |
| `threadId` | UUID | parent thread (existing); `thread_id` |
| `authorId` | UUID | author (existing); `author_id` |
| `body` | string | content, `≤ 10000` (existing); **retained even when hidden/removed** (FR-009) |
| `createdAt` | DateTime (UTC) | ordering key (existing); `created_at` |
| `parentPostId` | UUID? | **new** — the post this replies to; null = top-level; `parent_post_id` |
| `depth` | int | **new** — 0 top-level, else `min(parent.depth+1, maxDepth)` (D1/FR-002) |
| `editedAt` | DateTime? | **new** — set on author edit within the window (FR-010); `edited_at` |
| `hiddenAt` | DateTime? | **new** — moderator hide; tombstoned for ordinary members (FR-008); `hidden_at` |
| `removedAt` | DateTime? | **new** — author/moderator delete-with-tombstone (FR-010); `removed_at` |
| `deletedAt` | DateTime? | **new** — soft-delete (Art. IX); `deleted_at` |

### DiscussionSettings (new, per organization)
The three per-org discussion policy knobs fixed by the Clarifications.

| Field | Type | Notes |
|---|---|---|
| `tenantId` | UUID | primary key; one row per org; `tenant_id` |
| `maxReplyDepth` | int | default **3** (FR-002); `max_reply_depth` |
| `dmScope` | string | `share_course` (default) \| `org` (FR-007); `dm_scope` |
| `editWindowMinutes` | int | default **15** (FR-010); `edit_window_minutes` |
| `updatedAt` | DateTime (UTC) | `updated_at` |

> Absent a row, the application falls back to the documented defaults (D2, fail-safe).

### DirectConversation (new aggregate root)
A private one-to-one exchange between two members within one organization.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | identity |
| `tenantId` | UUID | organization scope; `tenant_id` |
| `participantKey` | string | canonical `sorted(memberA,memberB).join(':')`; unique per tenant (D4); `participant_key` |
| `lastMessageAt` | DateTime? | denormalized for inbox ordering; `last_message_at` |
| `createdAt` | DateTime (UTC) | `created_at` |

### ConversationParticipant (new)
One member's membership of a conversation, carrying their private read state.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | identity |
| `tenantId` | UUID | `tenant_id` |
| `conversationId` | UUID | FK → `DirectConversation`; `conversation_id` |
| `memberId` | UUID | the account; `member_id` |
| `lastReadAt` | DateTime? | last message timestamp this member has read (FR-006); `last_read_at` |
| `archivedAt` | DateTime? | per-member hide-from-inbox; `archived_at` |

### DirectMessage (new)
A single message within a direct conversation.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | identity |
| `tenantId` | UUID | `tenant_id` |
| `conversationId` | UUID | FK → `DirectConversation`; `conversation_id` |
| `senderId` | UUID | the sending member; `sender_id` |
| `body` | string | content `≤ 10000`; retained when removed (FR-009); `body` |
| `createdAt` | DateTime (UTC) | ordering key; `created_at` |
| `editedAt` | DateTime? | author edit within the window (FR-010); `edited_at` |
| `removedAt` | DateTime? | author/moderator delete-with-tombstone; `removed_at` |
| `deletedAt` | DateTime? | soft-delete (Art. IX); `deleted_at` |

### ModerationAction (new, queryable moderation history)
A recorded act of hiding, removing, or restoring a piece of content (FR-009/FR-016).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | identity |
| `tenantId` | UUID | `tenant_id` |
| `moderatorId` | UUID | who acted; `moderator_id` |
| `targetType` | string | `post` \| `direct_message`; `target_type` |
| `targetId` | UUID | the moderated item; `target_id` |
| `action` | string | `hide` \| `remove` \| `restore`; `action` |
| `reason` | string? | `≤ 1000`, optional; `reason` |
| `createdAt` | DateTime (UTC) | append-only; `created_at` |

### AbuseReport (new)
A member's flag that a piece of content is objectionable (FR-011).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | identity |
| `tenantId` | UUID | `tenant_id` |
| `reporterId` | UUID | who reported; `reporter_id` |
| `targetType` | string | `post` \| `direct_message`; `target_type` |
| `targetId` | UUID | the reported item; `target_id` |
| `reason` | string | `≤ 1000`; `reason` |
| `status` | string | `open` (default) \| `resolved` \| `dismissed`; `status` |
| `resolvedById` | UUID? | moderator who resolved; `resolved_by_id` |
| `createdAt` | DateTime (UTC) | `created_at` |

## Value objects

- **ReplyDepth** — `min(parent.depth + 1, maxDepth)`; top-level = 0. A reply at the cap re-parents to
  its deepest in-bounds ancestor (`parentPostId` set to that ancestor, `depth = maxDepth`) (D1/FR-002).
- **ParticipantKey** — `sorted([memberA, memberB]).join(':')`; the order-independent identity of a
  one-to-one conversation, so `(actor→target)` and `(target→actor)` resolve to the same row (D4/FR-004).
- **DmScope** — `share_course | org`; the per-org contactability rule (D5/FR-007).
- **ContentState (derived, not stored)** — `visible | hidden | removed`, computed from
  `removedAt`/`hiddenAt`; drives whether reads show the body or a tombstone for ordinary members.
- **ModeratorAuthority (derived)** — `staff` from 022's `assertParticipant` (owning instructor or
  org-admin) for course content; org-admin-only for DMs (D9/FR-008).
- **Cursor (opaque)** — base64 of `{ createdAt, id }`; the keyset continuation marker (D3/FR-003).

## Read models

- **ThreadTree** — a thread's posts assembled into a bounded nested tree (top-level oldest-first,
  replies ordered under their parent by `(createdAt, id)`), one page at a time; hidden/removed nodes
  render as tombstones for ordinary members but preserve children (FR-001/FR-008/FR-010).
- **InboxList** — the actor's `DirectConversation`s newest-`lastMessageAt`-first, each with the other
  participant, the latest message + time, and an `unread` flag (`lastMessageAt > myLastReadAt`) plus a
  per-conversation unread count (FR-006).
- **Page<T>** — `{ items: T[], nextCursor: string | null }`; the universal paged envelope (D3).

## Invariants

- **INV-1 (tenant scope, Art. IV):** every post, conversation, participant, message, moderation action,
  report, and settings row carries `tenant_id`; every read/write filters by the principal's `tenantId`.
  No cross-org path (FR-014, SC-007). Invariant-tested.
- **INV-2 (course/thread scope):** a reply's `parentPostId` MUST belong to the same `(tenant, thread)`;
  a thread belongs to one `(tenant, course)` (inherited from 022). A post read is validated against its
  thread within the same `(tenant, course)` (FR-014).
- **INV-3 (bounded depth, FR-002):** `depth ≤ maxReplyDepth`; a reply whose computed depth would exceed
  the cap re-parents to the deepest in-bounds ancestor — there is no post with `depth > maxReplyDepth`.
- **INV-4 (one conversation per pair, FR-004):** unique `(tenant_id, participant_key)`; a second send
  between the same two members continues the existing conversation (no fork). A `DirectConversation` has
  exactly two `ConversationParticipant` rows.
- **INV-5 (DM privacy, FR-005, SC-003):** a `DirectMessage`/conversation is readable only by its two
  participants, plus an org-admin acting under policy; every DM read filters by
  `memberId = actor OR actor isOrgAdmin`. No third party path exists.
- **INV-6 (contactability fail-closed, FR-007, SC-003):** a send is permitted only when
  `DmContactabilityPolicy.canMessage` returns true under the org's `dmScope` (default `share_course`);
  a refused send creates no conversation and no message. Evaluated server-side on every send.
- **INV-7 (content retained on moderation, FR-009, SC-005):** hide/remove sets a state flag and a
  tombstone for ordinary members but never clears `body`; the original is always retrievable by a
  moderator. Every hide/remove/restore writes a `ModerationAction` + an `AuditRecord`.
- **INV-8 (edit window, FR-010):** an author edit succeeds only when
  `now - createdAt ≤ editWindowMinutes`; otherwise `EditWindowClosedError`. Delete is allowed at any
  time and tombstones the item, preserving children.
- **INV-9 (report dedup, FR-011, SC-005):** unique `(tenant_id, reporter_id, target_type, target_id)`;
  a duplicate report is a swallowed-P2002 no-op — a member cannot inflate a report.
- **INV-10 (notify exactly-once, FR-012/FR-013, SC-006):** reply/mention/DM notifications are produced
  only by emitting `DiscussionReplyAdded` / `DiscussionUserMentioned` / `DirectMessageSent` to the
  outbox in the same write tx; 033's subscriber dedups per source id so a redelivery does not
  double-notify. This feature never calls `notify()` directly (Art. XIV).
- **INV-11 (mentions resolve to eligible participants only, FR-012):** a mention notifies an account
  only if that account is itself a participant of the content's course; a mention of a non-participant
  is dropped (no notification, no existence leak).

## Domain events

All appended to the **003 transactional outbox** via `appendToOutbox` in the same transaction as the
write, and consumed by **033's single `NotificationOutboxSubscriber`** (Art. XIV). Category
`discussion_social` (already defined in 033) — no new category.

- **DiscussionReplyAdded** — `name: 'discussion.reply.added'`; payload
  `{ tenantId, courseId, threadId, postId, parentPostId, replyAuthorId, recipientId }` where
  `recipientId` is the author of the parent post (FR-013). Source id
  `discussion.reply.added:{postId}:{recipientId}` (dedup).
- **DiscussionUserMentioned** — `name: 'discussion.user.mentioned'`; one event per eligible mention,
  payload `{ tenantId, courseId, threadId, postId, mentionedById, recipientId }` (FR-012). Source id
  `discussion.user.mentioned:{postId}:{recipientId}`.
- **DirectMessageSent** — `name: 'discussion.dm.sent'`; payload
  `{ tenantId, conversationId, messageId, senderId, recipientId }` where `recipientId` is the other
  participant (FR-013). Source id `discussion.dm.sent:{messageId}:{recipientId}`.

*(No `DiscussionPostHidden`/`Restored` outbox event in this release — no downstream consumer yet (D6,
inferred).)*

## Prisma models

```prisma
/// 022 model EXTENDED by 049 — adds reply nesting, edit, and moderation/soft-delete state.
model DiscussionPost {
  id           String           @id @default(uuid(7)) @db.Uuid
  tenantId     String           @map("tenant_id") @db.Uuid
  threadId     String           @map("thread_id") @db.Uuid
  authorId     String           @map("author_id") @db.Uuid
  body         String
  createdAt    DateTime         @default(now()) @map("created_at")
  parentPostId String?          @map("parent_post_id") @db.Uuid          // 049
  depth        Int              @default(0)                              // 049
  editedAt     DateTime?        @map("edited_at")                        // 049
  hiddenAt     DateTime?        @map("hidden_at")                        // 049
  removedAt    DateTime?        @map("removed_at")                       // 049
  deletedAt    DateTime?        @map("deleted_at")                       // 049
  thread       DiscussionThread @relation(fields: [threadId], references: [id], onDelete: Cascade)
  parent       DiscussionPost?  @relation("PostReplies", fields: [parentPostId], references: [id])
  replies      DiscussionPost[] @relation("PostReplies")

  @@index([threadId])                                  // existing (022)
  @@index([tenantId, threadId, parentPostId, createdAt]) // 049 — paged tree read
  @@map("discussion_post")
}

/// 049 — per-org discussion policy (nesting cap, DM scope, edit window).
model DiscussionSettings {
  tenantId          String   @id @map("tenant_id") @db.Uuid
  maxReplyDepth     Int      @default(3) @map("max_reply_depth")
  dmScope           String   @default("share_course") @map("dm_scope")
  editWindowMinutes Int      @default(15) @map("edit_window_minutes")
  updatedAt         DateTime @updatedAt @map("updated_at")

  @@map("discussion_settings")
}

/// 049 — a private one-to-one conversation between two members of one org.
model DirectConversation {
  id             String                    @id @default(uuid(7)) @db.Uuid
  tenantId       String                    @map("tenant_id") @db.Uuid
  participantKey String                    @map("participant_key")
  lastMessageAt  DateTime?                 @map("last_message_at")
  createdAt      DateTime                  @default(now()) @map("created_at")
  participants   ConversationParticipant[]
  messages       DirectMessage[]

  @@unique([tenantId, participantKey])
  @@map("direct_conversation")
}

/// 049 — one member's membership of a conversation + private read state.
model ConversationParticipant {
  id             String             @id @default(uuid(7)) @db.Uuid
  tenantId       String             @map("tenant_id") @db.Uuid
  conversationId String             @map("conversation_id") @db.Uuid
  memberId       String             @map("member_id") @db.Uuid
  lastReadAt     DateTime?          @map("last_read_at")
  archivedAt     DateTime?          @map("archived_at")
  conversation   DirectConversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  @@unique([tenantId, conversationId, memberId])
  @@index([tenantId, memberId, archivedAt])            // inbox list per member
  @@map("conversation_participant")
}

/// 049 — a single direct message within a conversation.
model DirectMessage {
  id             String             @id @default(uuid(7)) @db.Uuid
  tenantId       String             @map("tenant_id") @db.Uuid
  conversationId String             @map("conversation_id") @db.Uuid
  senderId       String             @map("sender_id") @db.Uuid
  body           String
  createdAt      DateTime           @default(now()) @map("created_at")
  editedAt       DateTime?          @map("edited_at")
  removedAt      DateTime?          @map("removed_at")
  deletedAt      DateTime?          @map("deleted_at")
  conversation   DirectConversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  @@index([tenantId, conversationId, createdAt])       // paged message read
  @@map("direct_message")
}

/// 049 — queryable moderation history (hide/remove/restore); original content retained on the target.
model ModerationAction {
  id          String   @id @default(uuid(7)) @db.Uuid
  tenantId    String   @map("tenant_id") @db.Uuid
  moderatorId String   @map("moderator_id") @db.Uuid
  targetType  String   @map("target_type")  // post | direct_message
  targetId    String   @map("target_id") @db.Uuid
  action      String                          // hide | remove | restore
  reason      String?
  createdAt   DateTime @default(now()) @map("created_at")

  @@index([tenantId, targetType, targetId, createdAt])
  @@map("moderation_action")
}

/// 049 — a member's abuse report; one per (reporter, item) to prevent inflation.
model AbuseReport {
  id           String   @id @default(uuid(7)) @db.Uuid
  tenantId     String   @map("tenant_id") @db.Uuid
  reporterId   String   @map("reporter_id") @db.Uuid
  targetType   String   @map("target_type")  // post | direct_message
  targetId     String   @map("target_id") @db.Uuid
  reason       String
  status       String   @default("open")      // open | resolved | dismissed
  resolvedById String?  @map("resolved_by_id") @db.Uuid
  createdAt    DateTime @default(now()) @map("created_at")

  @@unique([tenantId, reporterId, targetType, targetId])  // INV-9 dedup
  @@index([tenantId, status, targetType, targetId])         // moderator queue
  @@map("abuse_report")
}
```

## Indexes

- `discussion_post (tenant_id, thread_id, parent_post_id, created_at)` — the paged tree read: fetch a
  thread's posts tenant-scoped, ordered, grouped by parent for in-memory tree assembly (D1/D3).
- `direct_conversation (tenant_id, participant_key)` **unique** — one conversation per pair (INV-4).
- `conversation_participant (tenant_id, conversation_id, member_id)` **unique** — exactly one membership
  row per member per conversation; `(tenant_id, member_id, archived_at)` — the per-member inbox list.
- `direct_message (tenant_id, conversation_id, created_at)` — keyset-paged message read (D3).
- `moderation_action (tenant_id, target_type, target_id, created_at)` — an item's moderation history.
- `abuse_report (tenant_id, reporter_id, target_type, target_id)` **unique** — report dedup (INV-9);
  `(tenant_id, status, target_type, target_id)` — the open-reports moderator queue.

## Migration notes

- One Prisma migration: **ALTER** `discussion_post` to add the six 049 columns + the new composite
  index (all nullable / defaulted, so the existing 022 rows backfill as top-level visible posts —
  `parent_post_id = NULL`, `depth = 0`, state columns `NULL`); **CREATE** `discussion_settings`,
  `direct_conversation`, `conversation_participant`, `direct_message`, `moderation_action`,
  `abuse_report`. No data migration of existing posts beyond defaults.
- **Append-only (Art. II/IX):** `moderation_action` is immutable once written — add it to
  `prisma/migrations-extra/append_only.sql`'s no-update/no-delete trigger set. The hide/remove/restore,
  author-delete, and report-resolution actions additionally write the existing append-only `AuditRecord`
  via the `AUDIT_RECORD` port (no new audit table). `abuse_report.status` advances (open→resolved), so
  the report row itself is **not** append-only; its resolution is captured in the audit trail.
- Soft-delete (`deleted_at`) is the default on `discussion_post` and `direct_message` (Art. IX); reads
  filter `deletedAt: null` for ordinary members.
- No new outbox table — the 003 `outbox_event` table is reused for the three new event types.
