# Tasks: Progress Tracking

**Feature ID:** `016-progress-tracking` · plan: `specs/016-progress-tracking/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Tasks below reflect what was ACTUALLY
> built (commit `b479b8d`).

## Phase 1 — Setup
- [x] T001 [setup] Create `apps/api/src/modules/progress` with domain/application/infrastructure/
  presentation folders and `progress.tokens.ts` (`COMPLETION_REPOSITORY`, `LESSON_LOOKUP`). [PRG]

## Phase 2 — Schema & data model
- [x] T010 [schema] Add Prisma model `LessonCompletion` (id, tenantId, learnerId, courseId, lessonId,
  completedAt) with `@@unique([tenantId, learnerId, lessonId])` and `@@index([tenantId, learnerId,
  courseId])`; update test-harness TRUNCATE list. [PRG]
- [x] T011 [test] Invariant test: a duplicate completion is an idempotent no-op (count stays 1) and
  cross-tenant reads return 0 — `progress.invariant.test.ts` + the idempotency assertion in
  `progress.integration.test.ts`. [PRG]

## Phase 3 — Domain (pure)
- [x] T020 [domain] `CourseProgress` read model + `percentage(completed, total)` helper (clamp 0..100,
  round, 0 on empty course); `CompletionRepository` + `PublishedLessonLookup` ports; typed errors
  `ProgressForbiddenError` (403) and `LessonNotCompletableError` (404). [PRG]
- [x] T021 [test] Unit coverage of the `percentage` bound/round/zero-total behavior (exercised via the
  integration percentage assertions: 50 → 100, never > 100). [PRG]

## Phase 4 — Application (use cases)
- [x] T030 [app] `ProgressService.recordCompletion` (enrolled check via `EnrollmentsService`, published
  check via `PublishedLessonLookup`, idempotent record, returns recomputed progress), `getProgress`
  (own), `computeFor(tenantId, learnerId, courseId)` (completion signal for 020 + prereq gating);
  Clock + IdGenerator injected. [PRG]
- [x] T031 [test] Use-case behavior verified in `progress.integration.test.ts`: records + computes %,
  idempotent re-record, refuses non-enrolled and unpublished/foreign lesson. [PRG]

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaCompletionRepository.record` (create in a tx + `appendToOutbox`
  `LessonCompleted`; swallow P2002 → idempotent no-op, no duplicate event) + `completedLessonIds`;
  `PrismaPublishedLessonLookup` (`isPublishedInCourse`, `publishedCount` over published, non-deleted
  lessons). [PRG]
- [x] T041 [test] Integration against local Postgres: completion persisted once, `LessonCompleted`
  emitted on first record only, percentage computed from real counts. [PRG]
- [x] T042 [infra] `CompletionAdapter` implementing 012's `CompletionPort` (`completedLessonIds` →
  `Set<string>`) so lesson prerequisite gating uses real completions. [PRG]
- [x] T043 [test] Integration: `CompletionAdapter` exposes recorded completions to 012 prereq gating. [PRG]

## Phase 6 — Presentation
- [x] T050 [api] `ProgressController` under `JwtAuthGuard`: `POST /v1/courses/:courseId/lessons/:lessonId/
  complete` (200, returns recomputed progress) and `GET /v1/courses/:courseId/progress`; principal
  supplies tenant + learner; OpenAPI tag `progress`. [PRG]
- [x] T051 [test] Contract coverage via the shared OpenAPI emit + the integration tests driving the
  service the controller delegates to. [PRG]

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `ProgressModule` imports `AuthModule` + `EnrollmentsModule`, provides
  `ProgressService` / `CompletionAdapter` and binds `COMPLETION_REPOSITORY` / `LESSON_LOOKUP`; exports
  `ProgressService` (for 020) + `CompletionAdapter`; rebind 012's `COMPLETION_PORT` to
  `CompletionAdapter` so prerequisite gating uses real completions. [PRG]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 ENROLLED-ONLY: a non-enrolled learner cannot record progress (`ProgressForbiddenError`).
- [x] INV-2 TENANT-ISOLATION: completions never cross organizations — a read under a different tenant
  sees 0 completed (Art. IV).
- [x] INV-3 AT-MOST-ONCE (covered in integration, backed by the DB unique index): re-recording the same
  completion yields exactly 1 stored row and no duplicate `LessonCompleted` event.
- [x] INV-4 BOUNDED-PERCENTAGE (`percentage` helper): computed share is always within `[0,100]`, never
  exceeds 100, and is 0 for an empty course.
