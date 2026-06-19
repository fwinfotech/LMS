# Implementation Plan: Assessments & Quizzes

**Feature ID:** `017-assessments-quizzes`
**Inputs:** `speckit-prompts/017-assessments-quizzes/plan.md` · spec: `specs/017-assessments-quizzes/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(Web authoring + take-quiz UI was
  scoped in the source plan but not built in this backend slice — inferred.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `class-validator` / `class-transformer` for boundary DTO validation, `@repo/shared-kernel`
  (AggregateRoot, value objects, domain errors, Clock, IdGenerator, AuditRecordPort). The deadline is a
  UTC instant rendered in the learner's IANA zone per feature 007.
- **Storage:** PostgreSQL — models `Assessment` and `Question` (options + correctAnswers stored as JSON
  on the question; `QuestionOption` / `AttemptRules` / `Attempt` / `AnswerCapture` from the source plan
  were not separate models — attempt rules are embedded columns on `Assessment`, and attempts/answers
  are owned by 018). No raw SQL in this slice; standard Prisma queries.
- **Testing:** Vitest — unit (`assessments.domain.test.ts`: question validation per kind, publish
  invariant, edit-while-published guard) and integration/invariant
  (`assessment.invariant.test.ts`: learner take view never exposes answers, enrollment + published
  gating, cross-tenant invisibility) against local Postgres.
- **Target Platform:** api (assessments module). *(No worker; grading/attempts are later features. Web
  SPA from the source plan deferred — inferred.)*
- **Project Type:** SpecKit "Web application" backend slice — `apps/api`, module `modules/assessments`
  in the 4-app monorepo.
- **Performance Goals:** assessment read p95 < 200 ms; authoring writes p95 < 300 ms (no hot path or
  high-concurrency attempt-start in this slice — that arrives with 018).
- **Constraints:** tenant isolation (IV); instructor-own-course authz via `CoursesService.get` (V);
  enrolled-learner gate on take via `EnrollmentsService.isEnrolled` (V); correct answers never
  serialized to a learner (V); `/v1` versioning (X); timezone-correct deadline as a stored UTC instant
  (XV); append-only audit on publish (II/IX). *(Idempotency-Key + pagination from the source plan apply
  to attempt-start/finish, which are deferred to 018 — inferred.)*
- **Scale/Scope:** thousands of assessments per org; up to 200 questions per assessment (enforced via
  `ArrayMaxSize(200)` at the boundary).

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Domain invariants (publish-needs-questions,
  choice-needs-correct-option, draft-only-edits) live in the `Assessment`/`Question` domain, free of
  NestJS/Prisma imports. Deadline modeled as a UTC instant. Authz in the application layer.
- [x] Gate 2 (post-design): re-checked. Domain is framework-free; controller is thin; repository sits
  behind `AssessmentRepository` port; learner view strips answers; tenant scoping on every repo call;
  audit on publish. Deviations recorded below.

## Design notes

- **data-model.md:** `Assessment` aggregate (state draft|published, embedded attempt rules
  `{ timeLimitMinutes?, maxAttempts, shuffle }`, `dueAt` UTC instant) with `Question` children
  (kind ∈ `mcq_single|mcq_multi|true_false|short_text`, prompt, points, position, options +
  correctAnswers). Invariants: ≥1 question to publish; choice question needs a valid correct option;
  question edits draft-only. Domain events `AssessmentCreated`, `AssessmentPublished`. Prisma models
  carry `tenant_id`; indexes `(tenant_id, course_id)` and `(assessment_id, position)`; soft-delete via
  `deleted_at`.
- **contracts/:** REST routes under `/v1` (see `contracts/routes.md`) — create/list assessments under a
  course, get/update assessment, set questions, publish/unpublish, author get, learner take. Typed
  errors: 403 (not course owner / not enrolled), 404 (not found / unpublished for learner), 422
  (validation: bad question shape, no-correct-option, publish-without-questions, edit-while-published).
- **application:** `AssessmentsService` use cases — `create`, `update` (title + rules), `setQuestions`
  (id-stable replace), `publish`, `unpublish`, `getForAuthor`, `listByCourse`, `getForLearner`.
  Authorization delegated to `CoursesService` (owner/admin) and `EnrollmentsService` (learner take).
  Audit emitted on first publish. Service is free of HTTP/SQL/Redis.
- **infrastructure:** `PrismaAssessmentRepository` implements the `AssessmentRepository` port (create,
  save, findById, remove (soft), listByCourse), all tenant-scoped.
- **presentation:** `AssessmentsController` — thin, `JwtAuthGuard`, `@CurrentUser()` principal, DTOs
  validated by the global ValidationPipe (whitelist + forbidNonWhitelisted).
- **frontend:** *(deferred — the source plan's instructor authoring + learner take-quiz web screens were
  not built in this slice. Inferred.)*
- **observability:** correlation IDs via the global request context; audit record on publish.
- **quickstart.md:** create a course → author an assessment with mixed question kinds → set a deadline +
  time limit + attempts → publish → enroll a learner → fetch the take view and confirm answers are
  withheld.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Attempt/AnswerCapture lifecycle deferred to 018-submissions (not built here) | The take/submit/answer-capture flow is the submissions aggregate's responsibility; keeping it out of 017 avoids a duplicate write model | Building attempts in 017 too would split ownership of the submission record across two modules |
| Options/correctAnswers stored as JSON on `Question` (no separate `QuestionOption` model) | Options are small, always loaded with the question, and never queried independently | A child table adds joins and migrations for no query benefit at this scale |
| Attempt rules embedded as columns on `Assessment` (no separate `AttemptRules` model) | Rules are 1:1 with the assessment and always read together | A separate table adds a join with zero independent lifecycle |
| `long_text` question kind and a "points > 0" publish gate not implemented | Out of scope for the MVP slice; short_text covers free-text grading needs in 019 | — |
