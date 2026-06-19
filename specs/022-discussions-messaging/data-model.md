# Data Model: Discussions & Messaging

**Feature ID:** `022-discussions-messaging`

> Reflects the **built slice**: course discussion threads + posts + staff announcements. Direct-message
> entities (Conversation, ConversationParticipant, Message), moderation entities (ModerationAction,
> AbuseReport), and outbox events from the source plan are **not** present in this slice (inferred).

## Entities

### DiscussionThread (aggregate root)
A conversation within a single course on a subject; the unit of grouping for posts.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID (v7) | identity |
| `tenantId` | UUID | organization scope (Art. IV) |
| `courseId` | UUID | course the thread belongs to |
| `authorId` | UUID | account that created the thread |
| `title` | string | subject; length-capped at the boundary (≤ 200) |
| `kind` | string | `thread` (default) or `announcement` |
| `createdAt` | datetime | default now |
| `posts` | DiscussionPost[] | ordered set of contributions |

### DiscussionPost
A single contribution to a thread. The thread's opening message is its first post.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID (v7) | identity |
| `tenantId` | UUID | organization scope (Art. IV) |
| `threadId` | UUID | parent thread (`onDelete: Cascade`) |
| `authorId` | UUID | account that authored the post |
| `body` | string | content; length-capped at the boundary (≤ 10000) |
| `createdAt` | datetime | default now; ordering key within a thread |

## Value objects

- **Thread kind:** `thread | announcement`. Announcement-kind is restricted to staff authors.
- **Participant access (derived, not persisted):** computed per request from course ownership,
  role (`atLeast(role, 'org_admin')`), and active enrollment; yields refuse / member / staff.

## Invariants

- **I-1 (tenant scope):** every thread and post carries `tenantId`; all reads/writes are filtered by
  the requesting principal's `tenantId`. No cross-tenant path exists.
- **I-2 (course scope):** every thread belongs to exactly one `(tenantId, courseId)`; post reads are
  validated against the parent thread within the same `(tenant, course)`.
- **I-3 (opening message):** creating a thread atomically creates its first post in one transaction.
- **I-4 (announcement authority):** only staff (owning instructor or org-admin) may create an
  announcement-kind thread.
- **I-5 (participation):** only the owning instructor, an org-admin, or an enrolled learner may read
  or write a course's discussions.

## Domain events

- **None emitted in this slice.** The source plan specified `AnnouncementPosted` and
  `DirectMessageSent` via the transactional outbox (consumed by 021); these are deferred (inferred).

## Prisma models (as built)

```prisma
model DiscussionThread {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  courseId  String   @map("course_id") @db.Uuid
  authorId  String   @map("author_id") @db.Uuid
  title     String
  kind      String   @default("thread") // thread | announcement
  createdAt DateTime @default(now()) @map("created_at")
  posts     DiscussionPost[]
  @@index([tenantId, courseId])
  @@map("discussion_thread")
}

model DiscussionPost {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  threadId  String   @map("thread_id") @db.Uuid
  authorId  String   @map("author_id") @db.Uuid
  body      String
  createdAt DateTime @default(now()) @map("created_at")
  thread    DiscussionThread @relation(fields: [threadId], references: [id], onDelete: Cascade)
  @@index([threadId])
  @@map("discussion_post")
}
```

## Indexes

- `discussion_thread (tenant_id, course_id)` — list a course's threads, tenant-filtered.
- `discussion_post (thread_id)` — list a thread's posts in order.

> Note: the source plan called for richer indexes (`(tenant_id, thread_id, position)`,
> inbox/message indexes) and soft-delete; not present in this slice (inferred).
