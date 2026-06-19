# Tasks: Discussions & Messaging

**Feature ID:** `022-discussions-messaging` · plan: `specs/022-discussions-messaging/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Build in layer
> order. This reflects the **built slice** (course threads + posts + staff announcements). Deferred
> scope (DMs, moderation, outbox events) is listed at the end and is **not** implemented.

## Phase 1 — Setup
- [x] T001 [setup] Create `apps/api/src/modules/discussions` module skeleton; register
  `DiscussionsModule` in the API app, importing `AuthModule` and `EnrollmentsModule`.

## Phase 2 — Schema & data model
- [x] T010 [schema] Add Prisma models `DiscussionThread` (`tenant_id`, `course_id`, `author_id`,
  `title`, `kind` default `thread`, `created_at`; index `(tenant_id, course_id)`) and
  `DiscussionPost` (`tenant_id`, `thread_id`, `author_id`, `body`, `created_at`; index `(thread_id)`;
  `onDelete: Cascade` from thread); generate migration; add tables to the test-harness reset list.
- [x] T011 [test] Cross-organization isolation invariant: a thread created in tenant A is not listable
  by a principal from tenant B (`discussion.invariant.test.ts`).

## Phase 3 — Domain (pure)
- [x] T020 [domain] Participation/visibility rule: a participant is the owning instructor, an org-admin
  (`atLeast(role, 'org_admin')`), or an enrolled learner; only staff (owner/org-admin) may author
  announcement-kind threads. Typed `ForbiddenError` / `NotFoundError` from `@repo/shared-kernel`.
- [x] T021 [test] Covered by the integration invariant test (announcements-staff-only,
  outsider-refused) — the rule has no separate pure-domain module in this slice (inferred).

## Phase 4 — Application (use cases)
- [x] T030 [app] `DiscussionsService` with injected `Clock` + `IdGenerator`: `assertParticipant`
  (resolves course access, returns `staff`), `createThread` (transactional thread + opening post;
  announcement guard), `addPost`, `listThreads`, `listPosts`.
- [x] T031 [test] Integration test: owner posts a thread; an unenrolled learner is refused; after
  `enroll`, the learner can post and read both posts; a learner is refused when posting an
  announcement (`discussion.invariant.test.ts`).

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] Persist threads/posts via `getClient('primary')`; thread + opening post written in a
  single `$transaction`; tenant-/course-filtered reads (threads newest-first take 100, posts
  oldest-first take 500). Reuse `EnrollmentsService.isEnrolled` and the courses table for ownership.
- [x] T041 [test] Integration coverage via the same invariant test (runs against local Postgres,
  `skipIf(!hasTestDb)`).

## Phase 6 — Presentation
- [x] T050 [api] `DiscussionsController` (versioned `courses`, `/v1`) guarded by `JwtAuthGuard`;
  `CurrentUser` → `Principal`; routes `POST/GET /:courseId/threads` and
  `POST/GET /:courseId/threads/:threadId/posts`; `CreateThreadDto` (title ≤ 200, body ≤ 10000,
  optional `kind`) and `CreatePostDto` (body ≤ 10000) validated by the global `ValidationPipe`;
  `@ApiTags('discussions')` for OpenAPI.
- [x] T051 [test] Access + announcement-gating behavior asserted through the service-level integration
  test (no separate e2e controller test in this slice — inferred).

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Export `DiscussionsService`; depend on `AuthModule` (policy/guards) and
  `EnrollmentsModule` (enrollment lookup) via Nest imports.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 **No cross-organization discussion access:** a thread/post in one tenant is never readable
  or listable by a principal of another tenant (every query filtered by `Principal.tenantId`).
- [x] INV-2 **No cross-course / non-participant access:** only the owning instructor, an org-admin, or
  an enrolled learner may read or post in a course's discussions; everyone else is refused
  (`assertParticipant`).
- [x] INV-3 **Announcements are staff-only:** a non-staff member cannot create an announcement-kind
  thread.

## Deferred (in source prompt; NOT implemented in this slice)
- [ ] D-1 Direct-message conversations, private inbox, unread counts, mark-read (FR-004…FR-007).
- [ ] D-2 Moderation (hide/remove/restore) retaining original content; abuse reports; author
  edit/delete (FR-011…FR-014).
- [ ] D-3 `AnnouncementPosted` / `DirectMessageSent` via transactional outbox with 021 as sole
  subscriber (FR-009).
- [ ] D-4 `Idempotency-Key` on announcement/message/reply POSTs; append-only audit on
  moderation/announcement (FR-017); Zod content boundary; cursor pagination; web/mobile UI.
