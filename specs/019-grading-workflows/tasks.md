# Tasks: Grading Workflows

**Feature ID:** `019-grading-workflows` · plan: `specs/019-grading-workflows/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This feature is a **GATE** feature
> (Art. II): it must not begin until the invariant suite for 015–018 is green, and it re-proves the
> no-grade-before-submission invariant.

## Phase 1 — Setup
- [x] T001 [setup] Create `apps/api/src/modules/grading` module skeleton (domain / application /
  presentation); register `GradingModule` importing `AuthModule`, `AssessmentsModule`,
  `SubmissionsModule`. [GRD]

## Phase 2 — Schema & data model
- [x] T010 [schema] (reuse) Grade data persists on the existing `Submission` row
  (`score`, `maxScore`, `feedback`, `status`, `gradedAt`, `gradedBy`) from feature 018 — no new table or
  migration. [GRD]
- [x] T011 [test] Integration assertion that a graded submission row carries `status='graded'` and the
  computed `score` (`grading.invariant.test.ts`). [GRD]

## Phase 3 — Domain (pure)
- [x] T020 [domain] `gradeAnswers(questions, answers)` — auto-score policy: selection types
  (mcq_single / mcq_multi / true_false) by set-equality (order-insensitive), short_text by case- and
  whitespace-insensitive match, missing answer = incorrect; `totalPoints(questions)` for default maximum
  (`domain/grade.ts`). [GRD]
- [x] T021 [test] Domain unit tests — mixed objective question scoring, order-insensitive multi-select,
  case/trim-insensitive short text, total points, missing-answer-is-wrong (`grading.domain.test.ts`). [GRD]

## Phase 4 — Application (use cases)
- [x] T030 [app] `GradingService.autoGrade` — load submission (tenant-scoped), owner authz via
  `assessments.getForAuthor`, compute score with `gradeAnswers`, persist via `submissions.applyGrade`,
  write audit (`application/grading.service.ts`). [GRD]
- [x] T031 [app] `GradingService.manualGrade` — owner authz, accept overall score + feedback, default
  maximum to `totalPoints`, persist via `applyGrade`, write audit. [GRD]
- [x] T032 [test] Application/integration tests — owning instructor auto-grades and the score finalizes on
  the submission; clock + audit injected (`grading.invariant.test.ts`). [GRD]

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] (reuse) Persistence delegated to the submissions Prisma repository via `applyGrade`;
  audit via the injected `AuditRecordPort`; clock via `Clock`. No grading-owned adapter. [GRD]
- [x] T041 [test] Covered by the integration test verifying the persisted submission row. [GRD]

## Phase 6 — Presentation
- [x] T050 [api] `GradingController` (thin, `JwtAuthGuard`): `POST /v1/grading/submissions/:id/auto`,
  `POST /v1/grading/submissions/:id/retry` (idempotent re-run of auto),
  `POST /v1/grading/submissions/:id/grade` with `ManualGradeDto` (class-validator). [GRD]
- [x] T051 [test] Authz + behavior tests — non-owner refused (403/ForbiddenError), non-existent submission
  refused (404/NotFoundError) (`grading.invariant.test.ts`). [GRD]

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `GradingModule` registered and `GradingService` exported; consumes
  `AssessmentsService` (owner authz + correct answers) and `SubmissionsService` (load + applyGrade). [GRD]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 **No grade before submission:** auto-grading a non-existent submission is refused and creates
  no grade (`grading.invariant.test.ts`).
- [x] INV-2 **Resource-scoped grading (Art. V):** a non-owning instructor (same org) cannot grade another
  course's submission (`ForbiddenError`).
- [x] INV-3 **Idempotent re-grade:** retry re-runs auto-grading and yields the same single grade for the
  submission (no duplicate, no double-count) — guaranteed structurally (one grade = the submission) and
  by deterministic scoring.

## Gaps vs. source prompt (deferred — not built in this slice)
- [ ] G-1 Draft→finalized state machine with learner-visibility gating (grade hidden until finalized).
- [ ] G-2 Persisted grading queue + listing endpoint with waiting-time/attempt reporting and SKIP LOCKED.
- [ ] G-3 Queued/background grading off the request path (BullMQ worker + DLQ + missed-tick alarm).
- [ ] G-4 `GradeCalculated` emitted via the transactional outbox with a single downstream subscriber.
- [ ] G-5 Regrade of a finalized grade with retained history (`regrade_of`).
- [ ] G-6 Structured rubric for manual grading.
- [ ] G-7 Learner-facing `GET /v1/grades` / `:id` (finalized-only) and instructor/learner web UIs.
- [ ] G-8 OpenAPI doc entries + regenerated `@repo/api-client` for the grading routes; `Idempotency-Key`.

## Run-3 note (2026-06-19)
- [x] Teacher grading UI built in apps/web (see specs/030) over POST /grading/submissions/:id/{auto,grade}.
  Backend grading was already complete. Follow-up: surface learnerId in the submissions-for-grading view.
