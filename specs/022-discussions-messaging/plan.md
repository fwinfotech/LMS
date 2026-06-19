# Implementation Plan: Discussions & Messaging

**Feature ID:** `022-discussions-messaging`
**Inputs:** `speckit-prompts/022-discussions-messaging/plan.md` · spec: `specs/022-discussions-messaging/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

> **Scope reality:** the source plan described a full discussions+messaging capability (DMs, inbox,
> moderation, abuse reports, outbox events, Zod content boundary, Idempotency-Key). The **built slice**
> is the course-forum core: discussion threads + posts + staff announcements, course- and tenant-scoped,
> role-gated. Fields below describe what was actually built; deferred scope is tracked in Complexity
> Tracking.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24). (No UI shipped in this slice; discussions
  surface lands in the web/mobile experience features 030/032 — inferred.)
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `class-validator` (DTO validation + length caps), `@repo/shared-kernel` (`Clock`, `IdGenerator`,
  typed `ForbiddenError`/`NotFoundError`). Consumes the **auth** module (`Principal`, `atLeast`,
  `JwtAuthGuard`, `CurrentUser`) and the **enrollments** module (`EnrollmentsService.isEnrolled`) via
  in-process Nest providers. *(Redis/BullMQ, Zod, and TanStack Query from the source plan are not used
  in this slice.)*
- **Storage:** PostgreSQL — Prisma models `DiscussionThread` (tenant + course scoped; `kind` =
  `thread | announcement`) and `DiscussionPost` (tenant + thread scoped; `body`, `createdAt`). Thread
  creation and its opening post are written in one `$transaction`. No raw SQL; no soft-delete column in
  this slice.
- **Testing:** Vitest — integration + invariant tests against local Postgres
  (`discussion.invariant.test.ts`): owner-posts / enrolled-learner-participates / outsider-refused /
  announcements-staff-only, and a no-cross-organization invariant. Skipped automatically when no test
  DB is configured (`describe.skipIf(!hasTestDb)`).
- **Target Platform:** api (discussions module). No worker, web, admin, or mobile surface in this slice.
- **Project Type:** SpecKit "Web application" structure — backend `apps/api` within the 4-app monorepo;
  this slice touches **api only**.
- **Performance Goals:** sub-second post/reply and thread/post listing under normal load; threads
  capped at 100 newest, posts capped at 500 oldest per read (bounded result size in lieu of cursor
  pagination — inferred).
- **Constraints:** tenant isolation (IV) — every thread/post query filtered by `tenantId` from the
  `Principal`; resource-scoped authz (V) — read/post gated by course ownership, org-admin role, or
  active enrollment (`assertParticipant`); announcements gated to staff; content length caps via DTO
  validators (XVIII intent satisfied with class-validator); typed errors — `ForbiddenError` (403),
  `NotFoundError` (404); `/v1` versioned routes.
- **Scale/Scope:** thousands of posts per active course; single-course read paths. Inbox/DM scale from
  the source plan is out of scope.

## Constitution Check

- [x] **Gate 1 (pre-research):** No violations for the built slice. Deviations from the source plan
  (deferred DMs/moderation/outbox; class-validator instead of Zod; no Idempotency-Key; no audit) are
  recorded in Complexity Tracking.
- [x] **Gate 2 (post-design):** Re-checked. Visibility/announcement rules live in
  `DiscussionsService` (application layer); every query is tenant- and course-scoped with explicit
  `Principal.tenantId`; authz is resource-scoped (course-access for read/post, staff for
  announcement); no-cross-course/no-cross-tenant proven by the invariant test. Outbox events,
  moderation audit, and DM contactability are **not present** (deferred — see below).

## Design notes

- **data-model.md:** `DiscussionThread` (course-scoped, `kind` thread/announcement, ordered posts) and
  `DiscussionPost` (thread-scoped, body, createdAt). Invariants: a thread always belongs to one
  `(tenant, course)`; the opening message is the thread's first post; only staff may author
  announcement-kind threads. Indexes `(tenant_id, course_id)` on threads, `(thread_id)` on posts. No
  domain events emitted in this slice.
- **contracts/:** REST routes under `/v1` — `GET/POST /v1/courses/:courseId/threads`,
  `GET/POST /v1/courses/:courseId/threads/:threadId/posts`. Typed errors 403 (not a participant /
  non-staff announcement) and 404 (course or thread not found). OpenAPI tag `discussions`.
- **application:** `DiscussionsService` orchestrates the rules: `assertParticipant` resolves course
  access (owner / org-admin / enrolled) and returns a `staff` flag; `createThread` (transactional
  thread + opening post; announcement → staff-only), `addPost`, `listThreads`, `listPosts`. Clock and
  id generator injected for determinism.
- **infrastructure:** Direct Prisma access via `getClient('primary')` from within the module (this
  slice does not introduce a separate repository port for discussions — inferred deviation). Reuses
  the courses table for ownership lookup and `EnrollmentsService` for the enrollment check.
- **presentation:** thin `DiscussionsController` (versioned `courses` controller) guarded by
  `JwtAuthGuard`; `CurrentUser` supplies the `Principal`; `CreateThreadDto` / `CreatePostDto` enforce
  length caps via `class-validator` under the global `ValidationPipe`.
- **frontend:** none in this slice (deferred to web/mobile experience features).
- **observability:** inherits the platform request tracing/logging; no discussions-specific metrics in
  this slice.
- **quickstart.md:** seed a tenant + published course + instructor; create a thread and reply; enroll
  a learner who can then participate; confirm an outsider and a non-staff announcement are refused.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Direct messaging / inbox / unread counts (P2) not built | Slice prioritized the course-forum MVP; DM contactability policy (008) and inbox SQL deferred | Shipping forum core unblocks course conversation now; DMs can layer on later without reworking it |
| Moderation / abuse reports / author edit-delete not built | Out of MVP scope; needs moderation state machine + audit wiring | A read/post forum is independently testable and useful before moderation lands |
| No `AnnouncementPosted` / `DirectMessageSent` outbox events; 021 not wired | No downstream notification consumer exercised in this slice | Outbox emission is additive; can be inserted in the same create transaction later |
| No `Idempotency-Key` on POSTs | Forum posts are low-stakes and not financial; dedup deferred | Acceptable for thread/post creation; revisit when announcements feed notifications |
| Content validated with `class-validator` DTOs, not Zod | Reused the global `ValidationPipe`; length caps satisfy the content-boundary intent | Zod boundary can be added without changing the route shape |
| Direct Prisma in module (no dedicated repository port) | Small, single-aggregate slice kept in one module file | Extracting a port adds indirection without current payoff; refactor if the module grows |
| No soft-delete / hidden state on thread/post | Moderation deferred, so retention-on-hide is moot for now | Add columns with the moderation feature |
