# Tasks: Assessments & Quizzes

**Feature ID:** `017-assessments-quizzes` · plan: `specs/017-assessments-quizzes/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built.

## Phase 1 — Setup
- [x] T001 [setup] Scaffold `apps/api/src/modules/assessments` (domain / application / infrastructure /
  presentation) and register `AssessmentsModule` (imports Auth, Courses, Enrollments). [ASMT]

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma `Assessment` model (tenant_id, course_id, title, due_at, time_limit_minutes,
  max_attempts, shuffle, published, soft-delete) + `Question` model (assessment_id, position, type,
  prompt, options JSON, correct_answers JSON, points); indexes `(tenant_id, course_id)` and
  `(assessment_id, position)`; add `assessment`/`question` to the test-harness TRUNCATE list. [ASMT]
- [x] T011 [test] Cross-tenant invisibility integration test (author from another org → not found). [ASMT]

## Phase 3 — Domain (pure)
- [x] T020 [domain] `Question` — `QUESTION_TYPES` + `validateQuestion` enforcing per-kind shape
  (mcq_single: exactly one correct index; mcq_multi: ≥1; true_false: 0/1; short_text: ≥1 non-empty
  acceptable answer; prompt 1–2000; points 0..1000). [ASMT]
- [x] T021 [test] Domain unit tests for each question kind and rejection of bad shapes
  (`assessments.domain.test.ts`). [ASMT]
- [x] T022 [domain] `Assessment` aggregate — create (default maxAttempts 1, shuffle off), editMeta
  (title + rules with bounds), setQuestions (draft-only, stable positions), publish (requires ≥1
  question), unpublish; emits `AssessmentCreated` / `AssessmentPublished`. [ASMT]
- [x] T023 [test] Aggregate unit tests — refuses publish without questions; blocks question edits once
  published (`assessments.domain.test.ts`). [ASMT]

## Phase 4 — Application (use cases)
- [x] T030 [app] `AssessmentsService` — create / update / setQuestions (id-stable replace) / publish
  (audit on first publish) / unpublish / getForAuthor / listByCourse / getForLearner; author authz via
  `CoursesService.get`, learner take gated by `EnrollmentsService.isEnrolled`; `authorView` includes the
  answer key, `learnerView` strips `correctAnswers`. [ASMT]
- [x] T031 [test] Use-case integration test — learner take view withholds answers and requires
  published + enrolled (`assessment.invariant.test.ts`). [ASMT]

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaAssessmentRepository` implementing `AssessmentRepository`
  (create/save/findById/remove(soft)/listByCourse), all tenant-scoped; maps Question options/answers
  JSON. [ASMT]
- [x] T041 [test] Integration test against local Postgres exercising the repository via the service in
  the invariant suite. [ASMT]

## Phase 6 — Presentation
- [x] T050 [api] `AssessmentsController` (`/v1`, JwtAuthGuard) — POST/GET
  `courses/:courseId/assessments`, PATCH `assessments/:id`, PUT `assessments/:id/questions`, POST
  `assessments/:id/publish` + `/unpublish`, GET `assessments/:id`, GET `assessments/:id/take`; DTOs
  validated by the global whitelist ValidationPipe (`ArrayMaxSize(200)`, date-string dueAt, bounded
  rules). [ASMT]
- [x] T051 [test] Route behavior covered through the service-level invariant + domain suites. [ASMT]

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Bind `ASSESSMENT_REPOSITORY` → `PrismaAssessmentRepository`; export
  `AssessmentsService` for downstream features (018 submissions consumes the published assessment). [ASMT]

## Deferred (source-plan scope owned by later features)
- [ ] T070 [deferred] Timed-attempt lifecycle, per-attempt countdown, idempotent start/finish, answer
  capture → **018-submissions**. *(inferred)*
- [ ] T071 [deferred] Per-learner shuffle execution from a per-attempt seed → with the take/attempt flow
  in 018. *(inferred)*
- [ ] T072 [deferred] Instructor authoring + learner take-quiz web screens (apps/web) → web experience
  features. *(inferred)*

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1: A learner take view NEVER serializes `correctAnswers` for any question kind, and is
  reachable only for a published assessment by an enrolled learner.
- [x] INV-2: An assessment is invisible across organizations (tenant isolation — Art. IV).
- [x] INV-3: An assessment cannot be published without at least one question.
- [x] INV-4: A choice question cannot be saved without a valid correct option.

## Run-3 note (2026-06-19)
- [x] Learner take/submit UI built in apps/web (see specs/030; GET /assessments/:id/take + POST submissions).
  Backend authoring + take + grading were already complete.
