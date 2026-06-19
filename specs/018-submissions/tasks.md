# Tasks: Submissions

**Feature ID:** `018-submissions` · plan: `specs/018-submissions/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built.

## Phase 1 — Setup
- [x] T001 [setup] Add `modules/submissions` (domain / application / infrastructure / presentation) and
  register `SubmissionsModule`; depends on `AssessmentsModule` (017), media availability (013), outbox
  (`@repo/jobs`), and the shared kernel.

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma `submission` model: `tenantId`, `assessmentId`, `courseId`, `learnerId`,
  `attemptNumber`, `answers` (JSON), `fileAssetIds` (JSON), `status`, grade fields (`score`/`maxScore`/
  `feedback`/`gradedAt`/`gradedBy`), `submittedAt`; `@@unique(tenant, assessment, learner, attemptNumber)`;
  `@@index(tenant, assessment)` + `@@index(tenant, learner)`; add to test-harness TRUNCATE list. [SUB]
- [x] T011 [test] Single-capture + attempt-limit invariant: submitting yields attempt 1; a second submit
  past the limit is refused (`submission.invariant.test.ts`).

## Phase 3 — Domain (pure)
- [x] T020 [domain] `Submission` aggregate (`submission.ts`): `submit()` factory (status `submitted`,
  emits `SubmissionReceived`), `recordGrade()` (status `graded`, emits `GradeCalculated`), `rehydrate()`,
  `snapshot()`; errors `MaxAttemptsReachedError`, `AssessmentClosedError`, `FilesNotReadyError`
  (all `InvalidStateTransitionError`). [SUB]
- [x] T021 [test] Domain behavior covered via the invariant suite (status on submit, grade application
  only through an existing aggregate, immutable-snapshot copy of answers/files).

## Phase 4 — Application (use cases)
- [x] T030 [app] `SubmissionsService` (`submissions.service.ts`): `submit` (enrolled+published via 017
  `getForLearner`, refuse if `closed`, AV-gate files via media port, attempt-count vs `maxAttempts`,
  build aggregate, persist + outbox, audit `submission.received`), `listMine`, `listForGrading` (course
  owner via `getForAuthor`), `rawById` + `applyGrade` (load-then-grade, `NotFoundError` if absent). [SUB]
- [x] T031 [test] No-grade-before-exists + AV-gated file refusal use-case tests (clock/id injected,
  deterministic) in the invariant suite.

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaSubmissionRepository` implementing `SubmissionRepository`: `create`/`save`
  write the row and append events to the outbox in one `$transaction`; `findById` (tenant-filtered),
  `countAttempts`, `listByLearner`, `listByAssessment`. [SUB]
- [x] T041 [test] Integration against local Postgres: single-capture under the unique constraint;
  cross-tenant `rawById` returns null (Art. IV).

## Phase 6 — Presentation
- [x] T050 [api] `SubmissionsController` under `/v1`: `POST /assessments/:id/submissions` (201,
  rate-limit 30/60s, `SubmitDto` with bounded `answers`/`fileAssetIds`), `GET .../submissions/mine`,
  `GET .../submissions`; `JwtAuthGuard` + `@CurrentUser`; OpenAPI updated; `@repo/api-client` regenerated. [SUB]
- [x] T051 [test] Contract/e2e coverage of submit + the two reads (validation + authz paths).

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Export `SubmissionsService` so 019 grading consumes `rawById`/`applyGrade`; emit
  `SubmissionReceived` via the outbox for 019/021 to own downstream (no direct call into them).

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 NO GRADE BEFORE EXISTS: grading a non-existent submission is refused (`applyGrade` →
  `NotFoundError`).
- [x] INV-2 SINGLE CAPTURE + ATTEMPT LIMIT: one submission per attempt; a submit beyond `maxAttempts`
  (incl. a lost unique-constraint race) is refused with `MaxAttemptsReachedError`.
- [x] INV-3 AV-GATED FILE ANSWERS: a submission referencing an unavailable file is refused
  (`FilesNotReadyError`).
- [x] INV-4 TENANT ISOLATION: a submission is invisible to another organization (`rawById` cross-tenant
  → null).
