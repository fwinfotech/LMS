# Implementation Plan: Progress Tracking

**Feature ID:** `016-progress-tracking`
**Inputs:** `speckit-prompts/016-progress-tracking/plan.md` · spec: `specs/016-progress-tracking/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(Learner progress UI lands in 030/034–035
  on React 19; no UI is built in this slice.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), `@nestjs/swagger`,
  `@repo/shared-kernel` (Clock/IdGenerator, ForbiddenError/NotFoundError, AuditRecordPort), `@repo/jobs`
  (transactional outbox via `appendToOutbox`); consumes the `EnrollmentsService` (015) for the enrolled
  check and a `PublishedLessonLookup` over 012's lessons; supplies 012's `CompletionPort` via
  `CompletionAdapter`.
- **Storage:** PostgreSQL — model `LessonCompletion` with a tenant-aware unique index
  `(tenant_id, learner_id, lesson_id)` and a read index `(tenant_id, learner_id, course_id)`. Progress
  is **computed on read** (count of completed lessons over count of published lessons) — there is no
  persisted `CourseProgress` table. Outbox table reused from 003 to publish `LessonCompleted`.
- **Testing:** Vitest — unit (PercentageScore clamp/round/zero-total via the `percentage` helper),
  integration (idempotent completion upsert + percentage compute, enrolled-only and published-only
  refusals, CompletionAdapter exposing completions to 012), invariants-gate (enrolled-only refusal and
  cross-tenant isolation). Contract coverage via the shared OpenAPI emit.
- **Target Platform:** api (NestJS `modules/progress`).
- **Project Type:** SpecKit "Web application" structure; this slice touches `apps/api` only (the learner
  progress UI is built later in the web surface).
- **Performance Goals:** record-completion acknowledged p95 < 300ms; single-course progress read
  p95 < 250ms; learner-visible progress update after completion < 3s (SC-001, satisfied by returning the
  recomputed standing from the record call).
- **Constraints:** tenant isolation (IV) on every completion query; resource-scoped own-progress authz
  in the application layer (V) — a learner records/reads only their own progress, derived from the JWT
  principal; domain-enforced invariants — at-most-one completion per learner-and-lesson and percentage
  bounded 0–100 (II); completions recorded only for in-effect enrollments (via `EnrollmentsService`) and
  only for published lessons; typed errors 403 (not enrolled) / 404 (lesson not completable); `/v1`;
  timestamps stored UTC. No net-new PII beyond what 015 established, so no extra consent gate.
- **Scale/Scope:** up to ~300 countable lessons per course (012 curriculum scale); a learner enrolled in
  tens of courses; completion writes bursty (offline sync spikes), progress reads high-volume.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Invariants live in the domain (`percentage` clamp + the
      unique-index-backed at-most-once completion); use case is pure (no HTTP/SQL/Redis in
      `ProgressService`); every query carries `tenant_id`; own-progress authz from the principal; outbox
      `LessonCompleted` is single-owner; Prisma for CRUD/tx; typed errors; `/v1`.
- [x] Gate 2 (post-design): re-checked. Deviations from the source plan (no persisted CourseProgress,
      no Redis cache, no CourseCompleted event, no offline-batch/resume/overview endpoints, no
      completion-criteria config) recorded in Complexity Tracking — all are scope reductions, not
      constitution violations. The completion signal the no-cert-before-completion gate (016→020) depends
      on is provided by `computeFor`.

## Design notes

- **data-model.md:** entity `LessonCompletion` (id, tenantId, learnerId, courseId, lessonId,
  completedAt); value object `PercentageScore` realized as the pure `percentage(completed, total)`
  helper (clamp 0..100, round, 0 on empty course); read model `CourseProgress`
  (`{ completed, total, percentage, completedLessonIds }`) computed on read. Invariants: exactly one
  completion per `(tenant, learner, lesson)` (DB unique + P2002→idempotent no-op), immutable first
  `completedAt`, percentage in `[0,100]`. Event: `LessonCompleted` via the 003 outbox on first record
  (single owner; consumed by gamification 024 and others). Migration adds the table only.
- **contracts/:** REST routes under `/v1` — `POST /v1/courses/:courseId/lessons/:lessonId/complete`
  (record completion, returns recomputed progress, idempotent) and `GET /v1/courses/:courseId/progress`
  (read own progress). Typed errors: 403 not-enrolled, 404 lesson-not-completable. OpenAPI 3.1;
  `@repo/api-client` regenerated.
- **application:** `ProgressService` with `recordCompletion` (checks enrolled via `EnrollmentsService`,
  checks published lesson via `PublishedLessonLookup`, records idempotently, returns recomputed
  progress), `getProgress` (own), and `computeFor(tenantId, learnerId, courseId)` (the explicit
  completion signal for 020 and prerequisite gating). No HTTP/SQL/cache in the service.
- **infrastructure:** `PrismaCompletionRepository` (idempotent `create` in a tx + `appendToOutbox`
  `LessonCompleted`; P2002 swallowed so no duplicate event), `PrismaPublishedLessonLookup`
  (`isPublishedInCourse` + `publishedCount` over published, non-deleted lessons), and `CompletionAdapter`
  implementing 012's `CompletionPort` (returns the completed-lesson `Set` for prerequisite gating).
- **presentation:** thin `ProgressController` under `JwtAuthGuard`; principal supplies tenant + learner;
  no DTO body (path params only).
- **frontend:** none in this slice — the learner progress indicator / Grades view ships with the web
  experience (030/034–035) over `@repo/api-client`.
- **observability:** completion write and progress read inherit the platform correlation-ID logging;
  `LessonCompleted` carries learner/course/lesson identifiers (no PII).
- **quickstart.md:** enroll a learner in a published course, complete a lesson (and re-send to prove
  idempotency), read the percentage, complete the rest to reach 100, and observe the completion via the
  `CompletionAdapter`.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| No persisted `CourseProgress` table / `CourseCompleted` moment | Progress is cheaply derivable from completions + the published count; computing on read keeps progress always-consistent with the current countable set (FR-008/009) with no recompute job | A stored aggregate would need invalidation on every lesson-set change and risk staleness; deferred until read volume demands a cache |
| No Redis cache of computed progress | Read cost is two counts; within the p95 budget without a cache | Premature; a derived TTL'd cache (VIII) can be added if metrics demand it |
| No `CourseCompleted` event | Downstream (020) gates on the computed `percentage == 100` via `computeFor`; no separate event consumer needed yet | Emitting an event no one consumes adds outbox surface for no benefit |
| No dedicated offline-batch / resume-point / cross-course-overview endpoints | The idempotent `complete` endpoint already serves offline replay (032 calls it per completion); resume/overview compose from existing reads | Net-new endpoints not exercised by any consumer in this release |
| No configurable completion criteria / per-content-type rules / watch-threshold | Completion is "learner marks complete"; criterion is "all countable lessons complete" implied by `percentage == 100` | Configurable criteria add a config aggregate with no current consumer; deferred |
| `LessonNotCompletableError` surfaces as 404 (not 409) | Reuses shared `NotFoundError`; an unpublished/foreign lesson is "not found as a completable lesson of this course" | A 409 would imply a state conflict; the resource simply isn't a completable lesson |
