# Quickstart: Discussions Depth — DM, Threads & Moderation

**Feature ID:** `049-discussions-depth`

Demonstrates the slice end-to-end: nested replies past the cap, cursor pagination with no silent ceiling,
a private DM with fail-closed contactability and idempotent read, moderation that retains content, report
dedup, and the reply/mention/DM events reaching the notification owner (033).

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory) and the worker
  running 033's outbox subscriber (so emitted events become notifications).
- A published course (012) with an enrolled instructor (owner) and at least two enrolled learners (015)
  — learners A and B sharing the course, plus an outsider C **not** enrolled.
- The 022 forum tables present (this slice ALTERs `discussion_post` and adds the new tables).

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- discussions
# (direct-messages + moderation specs live under the same module)
# or run the whole gate
pnpm gate
```
The integration + invariant suites run against `TEST_DATABASE_URL` and skip when no test DB is configured
(`describe.skipIf(!hasTestDb)`, mirroring `discussion.invariant.test.ts`).

## Demo over HTTP
Authenticate as each actor (`/v1/auth/login`) and set `Authorization` as usual; non-idempotent POSTs
carry an `Idempotency-Key` header.

### P1 — nested replies + cursor pagination
1. Instructor creates a thread:
   ```
   POST /v1/courses/{courseId}/threads  { "title":"Week 1", "body":"Welcome" }  → 201 { id }
   ```
2. Learner A replies to the opening post, then B replies to A's reply, then A replies again 3 more levels
   deep (default cap = 3):
   ```
   POST /v1/courses/{courseId}/threads/{threadId}/posts  { "body":"q?", "parentPostId":"{openingPostId}" }
   → 201 { id, depth: 1, parentPostId }
   ... continue nesting; the 4th-level reply comes back depth: 3 with parentPostId re-parented to the
       deepest in-bounds ancestor (FR-002) — it does NOT nest further.
   ```
3. Read the thread as a paged tree:
   ```
   GET /v1/courses/{courseId}/threads/{threadId}/posts?limit=50
   → 200 { items: [ PostNode { replies:[...] } ], nextCursor: "<opaque>" | null }
   ```
   Follow `nextCursor` until it is `null` — every post is returned across pages with **0 silently
   omitted** (SC-001). Add a post between two page requests and confirm the same cursor neither skips nor
   repeats a row (FR-003).

### P2 — direct messaging
4. Learner A direct-messages co-enrolled learner B:
   ```
   POST /v1/direct-messages  { "recipientId":"{B}", "body":"hi" }  → 201 { conversationId, messageId }
   ```
5. B reads the inbox and the conversation, then marks it read (idempotent):
   ```
   GET  /v1/direct-messages                              → 200 { items:[{ unread:true,... }], nextCursor }
   GET  /v1/direct-messages/unread-count                 → 200 { count: 1 }
   GET  /v1/direct-messages/{conversationId}/messages    → 200 { items:[...], nextCursor }
   POST /v1/direct-messages/{conversationId}/read        → 204   (re-call → 204, no change)
   GET  /v1/direct-messages/unread-count                 → 200 { count: 0 }
   ```
6. A messages B again → **continues** the same conversation (no new conversation row; INV-4).

### P3 — moderation & authoring
7. Instructor hides Learner A's post; content is retained, ordinary members see a tombstone:
   ```
   POST /v1/moderation/post/{postId}/hide  { "reason":"off-topic" }  → 204
   ```
   A moderator read still returns the original body; an `AuditRecord` + `ModerationAction` are written
   (SC-005). Then restore it:
   ```
   POST /v1/moderation/post/{postId}/restore  → 204   (re-shown to ordinary members)
   ```
8. Author edits their own post inside the window, and is refused after it:
   ```
   PATCH /v1/courses/{courseId}/posts/{postId}  { "body":"fixed typo" }  → 200 { editedAt }
   # after editWindowMinutes (default 15) elapse:
   PATCH ... → 409 EditWindowClosedError    (delete still allowed: DELETE ... → 204, tombstoned)
   ```
9. Learner B reports a post once; a second identical report is a no-op (INV-9):
   ```
   POST /v1/moderation/reports  { "targetType":"post", "targetId":"{postId}", "reason":"spam" } → 201 {open}
   POST /v1/moderation/reports  { ...same... }  → returns the existing report (not inflated)
   ```

## Negative paths (must fail closed)
- Outsider **C** (not enrolled) posts/reads the course thread → `403` (`ForbiddenError`).
- A direct-messages a stranger they share no course with (default `share_course` scope) →
  `403 DmNotPermittedError`, and **no conversation/message is created** (SC-003).
- C tries to read A↔B's conversation messages → `403` (only the two participants + an org-admin may read).
- A non-author edits/deletes someone else's post → `403`; a non-moderator hides a post → `403`.
- A read under a **different organization** sees 0 threads / 0 conversations (tenant isolation, SC-007).

## Cross-module check (notifications via 033)
After step 2 (reply) and step 4 (DM), the worker's `NotificationOutboxSubscriber` consumes the
`DiscussionReplyAdded` / `DirectMessageSent` (and any `DiscussionUserMentioned`) outbox events and creates
exactly one `discussion_social` notification per recipient — visible via
`GET /v1/notifications?unread=true`. Re-running the outbox relay does **not** double-notify (dedup on the
source id; SC-006).
