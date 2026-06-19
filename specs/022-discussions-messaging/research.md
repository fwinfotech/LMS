# Research: Discussions & Messaging

**Feature ID:** `022-discussions-messaging`

> Key decisions for the built slice (course threads + posts + staff announcements) and the
> alternatives weighed. Items the source prompt left open are noted with how they were resolved or
> deferred.

## Decisions

- **D-1 — Ship the course-forum core first; defer DMs and moderation.** The MVP (P1) is a flat course
  discussion forum plus staff announcements (part of P3). Direct messaging (P2), moderation, and abuse
  reports (P3) are deferred. *Alternative:* build the full capability at once — rejected because the
  forum core is independently testable, immediately useful, and unblocks course conversation without
  the DM contactability policy or moderation state machine.

- **D-2 — Flat course forum, not threaded Q&A.** Resolves the source's `[NEEDS CLARIFICATION]` on
  thread shape: a thread has a title and an ordered list of posts; the opening message is the first
  post. *Alternative:* Q&A with accepted answers, or selectable-per-course — rejected as premature;
  flat forum covers ask/reply.

- **D-3 — Announcements as a thread `kind`, not a separate aggregate.** An announcement is a
  `DiscussionThread` with `kind = "announcement"`, restricted to staff authors, so it shares listing,
  storage, and access rules with ordinary threads. *Alternative:* a separate `Announcement` entity and
  route — rejected for this slice as duplicative; the kind discriminator is sufficient until targeting
  and broadcast events land.

- **D-4 — Access derived per request from course ownership + role + enrollment.** `assertParticipant`
  resolves the principal to refuse / member (enrolled learner) / staff (owning instructor or
  org-admin) by looking up the course owner and calling `EnrollmentsService.isEnrolled`. *Alternative:*
  a dedicated `CourseAccessPort` read model (as the source plan suggested) — reasonable later, but the
  direct lookup keeps the slice small and correct.

- **D-5 — Tenant isolation by always filtering on `Principal.tenantId`.** Every thread/post query
  carries the caller's tenant id; there is no code path that reads another tenant's content. Proven by
  the no-cross-organization invariant test.

- **D-6 — Validate content with `class-validator` DTOs under the global `ValidationPipe`.** Length caps
  (title ≤ 200, body ≤ 10000) and required-field checks run at the boundary. *Alternative:* Zod schemas
  at the boundary (Art. XVIII as written in the source plan) — deferred; the DTO caps satisfy the
  content-safety intent and can be swapped for Zod without changing route shapes (inferred deviation).

- **D-7 — No outbox events / no notifications wiring in this slice.** The source plan emitted
  `AnnouncementPosted` / `DirectMessageSent` via the transactional outbox with 021 as sole subscriber;
  deferred because no downstream consumer is exercised yet. The thread+post insert already runs in one
  `$transaction`, so adding an outbox row later is additive (inferred).

- **D-8 — Atomic thread + opening post.** Creating a thread writes the thread row and its first post in
  one `$transaction`, so a thread is never persisted without its opening message.

## Open questions (from source, status)

- Thread shape (flat vs Q&A): **resolved** → flat forum (D-2).
- Direct-message scope (peer-to-peer vs instructor-only): **deferred** (DMs not built).
- Announcement targeting (single course vs cohort vs org): **resolved for slice** → single course; only
  course-level announcements exist.
- Abuse-handling policy beyond hide/remove (muting, edit windows, rate limits): **deferred** (no
  moderation in slice).
