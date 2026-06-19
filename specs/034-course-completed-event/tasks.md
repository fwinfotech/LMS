# Tasks: Course Completion Event (Single Source of Truth)

**Feature ID:** `034-course-completed-event` · plan: `specs/034-course-completed-event/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This slice extends 016's
> `modules/progress` (api) and adds a single `CourseCompleted` subscriber in `apps/worker`.

## Phase 1 — Setup
- [ ] T001 [setup] Add completion-latch tokens to `apps/api/src/modules/progress/progress.tokens.ts`
  (`COURSE_COMPLETION_REPOSITORY`, `COURSE_COMPLETION_PORT`) alongside the existing 016 tokens; create the
  `course-completion.*` file slots under domain/application/infrastructure for this slice. [PRG]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma model `CourseCompletion` (id `uuid(7)`, tenantId, learnerId, courseId,
  completedAt) with `@@unique([tenantId, learnerId, courseId])`, `@@index([tenantId, learnerId])`,
  `@@map("course_completion")` in `packages/database/prisma/schema.prisma`; generate the migration adding
  the `course_completion` table only (no append-only trigger — latch is immutable by construction); add
  `course_completion` to the test-harness TRUNCATE list. [PRG]
- [ ] T011 [test] Invariant/schema test: the `(tenant_id, learner_id, course_id)` unique index rejects a
  second latch (P2002) and the table has no soft-delete column —
  `apps/api/src/modules/progress/course-completion.invariant.test.ts`. [PRG]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `CourseCompletionFact` read model `{ completed: boolean, completedAt: string | null }`
  and the pure `shouldLatch(percentage: number, alreadyLatched: boolean): boolean = percentage === 100 &&
  !alreadyLatched` decision; `CourseCompletionRepository` port (`latch(input)`, `findFact(tenant, learner,
  course)`) and `CourseCompletionPort` interface (`isCompleted`, `completedAt`) in
  `apps/api/src/modules/progress/domain/course-completion.ts`. [PRG]
- [ ] T021 [test] Domain unit tests for `shouldLatch` (true only at 100 && !alreadyLatched; false at <100,
  at 100-already-latched, and >100 never occurs) — `course-completion.domain.test.ts`. [PRG]

## Phase 4 — Application (use cases)
- [ ] T030 [app] Extend `ProgressService` in
  `apps/api/src/modules/progress/application/progress.service.ts`: add
  `maybeLatchCourseCompletion(actor, courseId, progress)` called from `recordCompletion` after recompute —
  when `progress.percentage === 100` it asks the repository to latch idempotently (latch decision stays
  pure; no SQL/HTTP in the service); add `getCompletion(actor, courseId): Promise<CourseCompletionFact>`
  (own-completion fact read); Clock injected. [PRG]
- [ ] T031 [test] Use-case unit tests (repository port mocked, clock injected): `recordCompletion` calls
  latch exactly once at first 100% and not at <100% nor on a re-record; `getCompletion` maps a present
  latch to `{completed:true, completedAt}` and an absent one to `{completed:false, completedAt:null}` —
  `course-completion.service.test.ts`. [PRG]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaCourseCompletionRepository` in
  `apps/api/src/modules/progress/infrastructure/prisma-course-completion.repository.ts`: `latch(input)`
  runs in one Prisma tx — `create` the `CourseCompletion` row AND `appendToOutbox` the `CourseCompleted`
  envelope (`aggregateType: 'CourseCompletion'`, `aggregateId: <completion id>`, `tenantId`, payload
  `{ learnerId, courseId, completedAt }`); swallow P2002 on the unique index so a concurrent/repeat latch
  inserts no second row and emits no second event; `findFact(tenant, learner, course)` single indexed
  lookup. [PRG]
- [ ] T041 [test] Integration against local Postgres: first 100% records exactly one `course_completion`
  row and exactly one `CourseCompleted` outbox row; a repeat/concurrent latch yields no second row or
  event; `findFact` returns the immutable `completedAt`; cross-tenant `findFact` returns
  `{completed:false}` — `course-completion.integration.test.ts`. [PRG]
- [ ] T042 [infra] `CourseCompletionAdapter` implementing `CourseCompletionPort` over `findFact`
  (`isCompleted` → latch presence, `completedAt` → the moment) in
  `apps/api/src/modules/progress/infrastructure/course-completion.adapter.ts`, exported from the progress
  module so 020 (certificates) and 012 (path gating) read the durable fact instead of re-deriving
  `percentage === 100`. [PRG]
- [ ] T043 [test] Integration: `CourseCompletionAdapter.isCompleted`/`completedAt` reflect a recorded
  latch and stay `true` after the live percentage drops below 100 (countable lesson added) —
  asserted in `course-completion.integration.test.ts`. [PRG]

## Phase 6 — Presentation
- [ ] T050 [api] Add `GET /v1/courses/:courseId/completion` to `ProgressController`
  (`apps/api/src/modules/progress/presentation/progress.controller.ts`) under `JwtAuthGuard`: principal
  supplies tenant + learner (own-completion only), returns `CourseCompletionFact` (200; `completed:false`
  for an uncompleted course, no 404); OpenAPI tag `progress`; regenerate `@repo/api-client`. [PRG]
- [ ] T051 [test] Contract/e2e coverage via the shared OpenAPI emit + an integration test driving the read
  route: returns `{completed:false,null}` before and `{completed:true,<moment>}` after first 100%, and a
  different-tenant principal sees `{completed:false}` — `course-completion.integration.test.ts`. [PRG]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] In `ProgressModule` (`apps/api/src/modules/progress/progress.module.ts`) provide
  `PrismaCourseCompletionRepository` (bind `COURSE_COMPLETION_REPOSITORY`) and `CourseCompletionAdapter`
  (bind `COURSE_COMPLETION_PORT`); inject the repository into `ProgressService`; export
  `CourseCompletionAdapter` for 020/012; rebind 020's certificate-completion read and 012's path-gating
  completion read to `CourseCompletionAdapter` so they consume the durable latch fact. [PRG]
- [ ] T061 [infra] Register the single-owner `CourseCompleted` subscriber in `apps/worker` on the
  `InMemoryEventBus` driving the `OutboxDispatcher`: handler `course-completed` wraps its body in
  `runOnce(messageId = <outbox row id>, handler = 'course-completed', fn)` and fans out (each idempotent on
  its own key) to certificate issuance (020, verifies the durable fact — GATE preserved), gamification
  award (024, `sourceType: 'course_completed'`, `sourceId: courseId`), and a completion notification
  (021/033); a second registration for `CourseCompleted` throws by design. [PRG]
- [ ] T062 [test] Worker-side test: driving the same `CourseCompleted` envelope through the dispatcher
  twice issues exactly one certificate, awards exactly one gamification award, and sends one notification
  (`runOnce` short-circuits the second with `ran:false`); a redelivery that slips past `runOnce` still
  double-issues nothing (each effect idempotent on its own key) — `apps/worker` `course-completed.test.ts`. [PRG]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 AT-MOST-ONE-LATCH: exactly one `CourseCompletion` exists per `(tenant, learner, course)` —
  a duplicate insert (P2002) is a swallowed no-op, no second row (DB unique index). (SC-001)
- [ ] INV-2 EXACTLY-ONE-EVENT: exactly one `CourseCompleted` event is ever emitted per `(tenant, learner,
  course)` — appended only inside the same tx as a successful first latch; the swallowed-P2002 path
  appends nothing, and re-records / re-reads / redelivery emit no second event. (FR-001, FR-004)
- [ ] INV-3 IMMUTABLE-MOMENT: `completedAt` is fixed at first latch and never updated — the recorded
  first-completion moment is identical across repeated reads. (SC-004)
- [ ] INV-4 LATCH-SURVIVES-CONTENT-CHANGE: the `CourseCompletion` row is never deleted or recomputed when
  countable lessons are added/removed; `completed` stays `true` and the event is not re-emitted even as the
  live percentage drops below 100. (FR-005, SC-003)
- [ ] INV-5 TENANT-ISOLATION: every latch read/write filters by `tenantId` and the event envelope carries
  `tenantId` — a read or subscriber under a different organization sees 0 facts and issues nothing. (FR-007, SC-005)
- [ ] INV-6 CERTIFICATE-BEFORE-COMPLETION-REFUSED: 020's GATE invariant is preserved — issuance is driven
  by `CourseCompleted` but still verifies the durable completion fact, so it cannot issue before completion. (Art. II)
