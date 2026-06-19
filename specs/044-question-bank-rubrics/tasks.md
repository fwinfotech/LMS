# Tasks: Question Banks & Rubric Grading

**Feature ID:** `044-question-bank-rubrics` · plan: `specs/044-question-bank-rubrics/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. All tasks UNCHECKED — this slice is not built yet.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/question-bank` with `domain/`/`application/`/
  `infrastructure/`/`presentation/` folders and `question-bank.tokens.ts`
  (`BANK_ITEM_REPOSITORY`, `POOL_REPOSITORY`, `ATTEMPT_SELECTION_REPOSITORY`). [ASSESS-DEPTH]
- [ ] T002 [setup] [P] Create `apps/api/src/modules/rubrics` with `domain/`/`application/`/
  `infrastructure/`/`presentation/` folders and `rubrics.tokens.ts` (`RUBRIC_REPOSITORY`). [ASSESS-DEPTH]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `BankItem`, `BankItemVersion` (with `@@unique([bankItemId,
  versionNumber])`, GIN index on `[tenantId, tags]`), `Pool`, `PoolItem` (`@@unique([poolId,
  bankItemId])`) to `packages/database/prisma/schema.prisma`; generate migration. [ASSESS-DEPTH]
- [ ] T011 [schema] [P] Add Prisma models `Rubric`, `RubricCriterion`, `RubricLevel`, `RubricAssessment`
  (`@@unique([tenantId, submissionId, rubricId])`), `RubricCriterionScore`
  (`@@unique([rubricAssessmentId, criterionId])`), `AttemptSelection`
  (`@@unique([tenantId, submissionId, poolId])`) to `packages/database/prisma/schema.prisma`. [ASSESS-DEPTH]
- [ ] T012 [schema] Extend existing `Question` (add `bankItemId`, `bankVersionId`, `weight` default 1,
  widen `type` to include `long_text`/`numeric`/`matching`/`fill_blank`/`file_upload`, add
  `@@index([tenantId, bankItemId])`) and `Assessment` (add `negativeMarking`, `requireRubric`,
  `rubricId`, `poolId`) in `packages/database/prisma/schema.prisma`; migration with nullable/defaulted
  columns so existing rows are unaffected. [ASSESS-DEPTH]
- [ ] T013 [schema] Update the test-harness TRUNCATE list to include `bank_item`, `bank_item_version`,
  `pool`, `pool_item`, `rubric`, `rubric_criterion`, `rubric_level`, `rubric_assessment`,
  `rubric_criterion_score`, `attempt_selection`. [ASSESS-DEPTH]
- [ ] T014 [test] Schema/invariant test in `apps/api/src/modules/question-bank/question-bank.invariant.test.ts`:
  `(bankItemId, versionNumber)` unique (INV-2), `(tenantId, submissionId, poolId)` unique (INV-4),
  `(tenantId, submissionId, rubricId)` unique (INV-5), `(rubricAssessmentId, criterionId)` unique (INV-6);
  cross-tenant reads return nothing (INV-10). [ASSESS-DEPTH]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `scoreQuestion(question, response, { negativeMarking }) → number | null` in
  `apps/api/src/modules/grading/domain/score-question.ts`: per-kind proportional credit (mcq_multi
  `(correct−incorrect)/totalCorrect` floored at 0 unless negative marking → `−points`; matching
  `correctPairs/totalPairs`; fill_blank `correctBlanks/totalBlanks`; numeric full-or-zero within
  tolerance/range; mcq_single/true_false/short_text full-or-zero; long_text/file_upload → `null`);
  integer points×100 fixed-point internally. [ASSESS-DEPTH]
- [ ] T021 [test] [P] Unit tests `apps/api/src/modules/grading/domain/score-question.test.ts`: each kind's
  proportional rule, negative-marking floor at 0 vs. bounded `−points`, numeric tolerance boundary,
  human-graded kinds return `null`, fixed-point determinism. [ASSESS-DEPTH]
- [ ] T022 [domain] [P] `scoreRubric(rubric, criterionScores) → { score, maxScore }` in
  `apps/api/src/modules/rubrics/domain/score-rubric.ts`: weighted sum `Σ weight × chosenLevel.points`,
  `maxScore = Σ weight × max(level.points)` (FR-014). [ASSESS-DEPTH]
- [ ] T023 [test] [P] Unit tests `apps/api/src/modules/rubrics/domain/score-rubric.test.ts`: weighted sum,
  maxScore, equal-weight default, deterministic re-compute. [ASSESS-DEPTH]
- [ ] T024 [domain] [P] `validateQuestion(input)` (extended) in
  `apps/api/src/modules/question-bank/domain/validate-question.ts`: per-kind validity for new kinds —
  reject numeric without expected value + tolerance/range, matching without paired keys, fill_blank
  without per-blank accepted answers; long_text/file_upload carry no key. [ASSESS-DEPTH]
- [ ] T025 [test] [P] Unit tests `apps/api/src/modules/question-bank/domain/validate-question.test.ts`:
  accept/reject per new kind, missing-key rejection paths. [ASSESS-DEPTH]
- [ ] T026 [domain] [P] `assertSufficient(pool, eligibleCount)` in
  `apps/api/src/modules/question-bank/domain/pool-draw.ts` (throws `PoolShortfallError` when
  `eligibleCount < drawCount`); `BankItem.newVersion` version-chain helper (monotonic versionNumber);
  typed errors `PoolShortfallError` (409), `RubricIncompleteError` (409),
  `CannotEditPublishedAssessmentError` (409 — reuse 017 if present), `BankItemNotFoundError` (404),
  `NotOwnerError`/reuse `ForbiddenError` (403); ports `BankItemRepository`, `PoolRepository`,
  `AttemptSelectionRepository`, `RubricRepository`. [ASSESS-DEPTH]
- [ ] T027 [test] [P] Unit tests `apps/api/src/modules/question-bank/domain/pool-draw.test.ts`:
  `assertSufficient` throws on shortfall and passes at exactly N; `newVersion` increments monotonically. [ASSESS-DEPTH]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `QuestionBankService` in
  `apps/api/src/modules/question-bank/application/question-bank.service.ts`: `createItem` (first version
  via `validateQuestion`), `newVersion` (append immutable version, emit `BankItemVersioned`),
  `updateTags`, `searchItems` (tenant + tag filtered, paginated), `softDelete`, `addToAssessment`
  (snapshot current version onto draft `Question`, draft-only guard), `resyncQuestion` (re-copy latest
  version, draft-only); owner/admin authz via `CoursesService.get`; Clock + IdGenerator injected; no
  HTTP/SQL/Redis. [ASSESS-DEPTH]
- [ ] T031 [test] [P] Use-case unit tests
  `apps/api/src/modules/question-bank/application/question-bank.service.test.ts`: snapshot-on-add copies
  version content, new-version append, resync re-copies latest while draft, published guard, non-owner
  refusal, tag search pagination (clock/id injected, deterministic). [ASSESS-DEPTH]
- [ ] T032 [app] `PoolService` in `apps/api/src/modules/question-bank/application/pool.service.ts`:
  `configureSection` (create/attach pool by tag or explicit set, `assertSufficient` against eligible
  count, draft-only guard), `removeSection`, `drawForAttempt(tenantId, submissionId, poolId)`
  (idempotent — returns existing `AttemptSelection` if present, else persists one draw); owner/admin
  authz; no HTTP/SQL/Redis. [ASSESS-DEPTH]
- [ ] T033 [test] [P] Use-case unit tests
  `apps/api/src/modules/question-bank/application/pool.service.test.ts`: shortfall → `PoolShortfallError`,
  sufficient passes, `drawForAttempt` fixed-per-attempt (second call returns same selection),
  non-owner refusal. [ASSESS-DEPTH]
- [ ] T034 [app] [P] `RubricsService` in `apps/api/src/modules/rubrics/application/rubrics.service.ts`:
  `create` (criteria × levels, reject empty criteria / criterion with no levels), `get`, `list`
  (tenant-scoped, paginated), `replaceGrid`, `softDelete`, `attachToAssessment` (with `requireRubric`),
  `attachToQuestion`; owner/admin authz; no HTTP/SQL/Redis. [ASSESS-DEPTH]
- [ ] T035 [test] [P] Use-case unit tests
  `apps/api/src/modules/rubrics/application/rubrics.service.test.ts`: create grid, reject empty
  criteria/levels, attach to assessment/question, non-owner refusal, list pagination. [ASSESS-DEPTH]
- [ ] T036 [app] Extend `GradingService` in
  `apps/api/src/modules/grading/application/grading.service.ts`: add `rubricGrade(actor, submissionId,
  { rubricId, selections })` — load submission (404 if absent, INV-9), owner authz via
  `AssessmentsService.getForAuthor`, validate one level per criterion (`RubricIncompleteError` 409) and
  level-belongs-to-criterion (422), `scoreRubric`, persist `RubricAssessment` + scores idempotently,
  `applyGrade` to `Submission`, emit `RubricGradeFinalized` + audit `rubric.finalized`; switch
  `gradeAnswers`/auto-grade to call `scoreQuestion` (per-kind partial credit, negative-marking flag from
  assessment). [ASSESS-DEPTH]
- [ ] T037 [test] [P] Use-case unit tests
  `apps/api/src/modules/grading/application/grading.rubric.service.test.ts`: rubric grade computes
  weighted score, incomplete → `RubricIncompleteError`, level-mismatch → 422, non-owner → `ForbiddenError`,
  missing submission → `NotFoundError`, idempotent re-grade yields one unchanged grade; auto-grade
  partial-credit path. [ASSESS-DEPTH]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaBankItemRepository` in
  `apps/api/src/modules/question-bank/infrastructure/prisma-bank-item.repository.ts`: create item + first
  version in a tx; append version + bump `currentVersionId` + `appendToOutbox` `BankItemVersioned` in
  one tx; tag search (tenant + GIN tags, paginated); soft-delete; all queries filter `tenantId`. [ASSESS-DEPTH]
- [ ] T041 [test] [P] Integration test
  `apps/api/src/modules/question-bank/infrastructure/prisma-bank-item.repository.integration.test.ts`
  against local Postgres: version append monotonic, `BankItemVersioned` emitted once, tag search
  tenant-scoped, cross-tenant read returns nothing. [ASSESS-DEPTH]
- [ ] T042 [infra] [P] `PrismaPoolRepository` + `PrismaAttemptSelectionRepository` in
  `apps/api/src/modules/question-bank/infrastructure/prisma-pool.repository.ts`: pool CRUD, eligible-item
  count (tag predicate or explicit `PoolItem` set), and `drawForAttempt` raw SQL
  `ORDER BY random() LIMIT n` persisted once to `AttemptSelection` (swallow unique violation → return
  existing, INV-4); all queries filter `tenantId`. [ASSESS-DEPTH]
- [ ] T043 [test] [P] Integration test
  `apps/api/src/modules/question-bank/infrastructure/prisma-pool.repository.integration.test.ts`: random
  draw of N persisted once, second draw returns same selection, eligible-count vs. drawCount, two
  attempts get independent selections of equal count. [ASSESS-DEPTH]
- [ ] T044 [infra] [P] `PrismaRubricRepository` in
  `apps/api/src/modules/rubrics/infrastructure/prisma-rubric.repository.ts`: rubric + criteria + levels
  create/replace/get/list (ordered by position), soft-delete; tenant-scoped. [ASSESS-DEPTH]
- [ ] T045 [test] [P] Integration test
  `apps/api/src/modules/rubrics/infrastructure/prisma-rubric.repository.integration.test.ts`: grid
  round-trip ordered by position, replace-grid, tenant isolation. [ASSESS-DEPTH]
- [ ] T046 [infra] `PrismaRubricAssessmentRepository` in
  `apps/api/src/modules/grading/infrastructure/prisma-rubric-assessment.repository.ts`: upsert
  `RubricAssessment` + `RubricCriterionScore` rows + `applyGrade` on `Submission` + `appendToOutbox`
  `RubricGradeFinalized` + `AuditRecordPort` `rubric.finalized` in one tx; idempotent on
  `(tenantId, submissionId, rubricId)` (INV-5). [ASSESS-DEPTH]
- [ ] T047 [test] [P] Integration test
  `apps/api/src/modules/grading/infrastructure/prisma-rubric-assessment.repository.integration.test.ts`:
  finalize writes one `RubricAssessment`, re-grade overwrites scores (count stays 1) and yields one
  unchanged grade, `RubricGradeFinalized` + audit emitted, cross-tenant isolation. [ASSESS-DEPTH]

## Phase 6 — Presentation
- [ ] T050 [api] `QuestionBankController` in
  `apps/api/src/modules/question-bank/presentation/question-bank.controller.ts` under `JwtAuthGuard`:
  `POST /v1/question-bank/items` (201, Idempotency-Key), `POST …/{itemId}/versions` (201,
  Idempotency-Key), `PATCH …/{itemId}` (tags), `GET …/items` (paginated search), `DELETE …/{itemId}`
  (204); validated DTOs (`whitelist`/`forbidNonWhitelisted`); OpenAPI tag `question-bank`. [ASSESS-DEPTH]
- [ ] T051 [test] [P] Contract/e2e test
  `apps/api/src/modules/question-bank/presentation/question-bank.controller.e2e.test.ts`: create→version→
  search→delete happy path, 422 invalid key, 404 cross-org item; OpenAPI emit coverage. [ASSESS-DEPTH]
- [ ] T052 [api] Pool + bank-to-assessment routes on the assessments surface in
  `apps/api/src/modules/question-bank/presentation/assessment-extensions.controller.ts` (or fold into
  017's `AssessmentsController`): `POST /v1/assessments/:id/questions/from-bank`,
  `POST /v1/assessments/:id/questions/:qid/resync`, `PUT /v1/assessments/:id/pool-section`,
  `DELETE /v1/assessments/:id/pool-section`; typed errors 409 pool-shortfall / published, 404, 422;
  OpenAPI tag `assessments`. [ASSESS-DEPTH]
- [ ] T053 [test] [P] Contract/e2e test
  `apps/api/src/modules/question-bank/presentation/assessment-extensions.controller.e2e.test.ts`:
  from-bank snapshot, resync draft-only, pool-section 409 shortfall body `{ eligibleCount, drawCount }`,
  published-edit 409. [ASSESS-DEPTH]
- [ ] T054 [api] [P] `RubricsController` in
  `apps/api/src/modules/rubrics/presentation/rubrics.controller.ts` under `JwtAuthGuard`:
  `POST /v1/rubrics` (201, Idempotency-Key), `GET /v1/rubrics/:id`, `GET /v1/rubrics` (paginated),
  `PUT /v1/rubrics/:id`, `DELETE /v1/rubrics/:id`, `POST /v1/assessments/:id/rubric`,
  `POST /v1/assessments/:id/questions/:qid/rubric`; validated DTOs; OpenAPI tag `rubrics`. [ASSESS-DEPTH]
- [ ] T055 [test] [P] Contract/e2e test
  `apps/api/src/modules/rubrics/presentation/rubrics.controller.e2e.test.ts`: create grid, 422 empty
  criteria, attach to assessment/question, list pagination, cross-org 404. [ASSESS-DEPTH]
- [ ] T056 [api] Extend `GradingController` in
  `apps/api/src/modules/grading/presentation/grading.controller.ts`:
  `POST /v1/grading/submissions/:id/rubric-grade` (200 → `{ submissionId, score, maxScore, status,
  feedback }`; 409 incomplete, 403 not-owner, 404, 422; no Idempotency-Key — idempotent on
  `(submission, rubric)`); OpenAPI tag `grading`. [ASSESS-DEPTH]
- [ ] T057 [test] [P] Contract/e2e test
  `apps/api/src/modules/grading/presentation/grading.rubric.controller.e2e.test.ts`: rubric-grade happy
  path, 409 incomplete, 403 non-owner, 404 missing submission, re-grade returns unchanged grade. [ASSESS-DEPTH]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `QuestionBankModule` in `apps/api/src/modules/question-bank/question-bank.module.ts`:
  imports `AuthModule` + `CoursesModule` + `AssessmentsModule`; provides `QuestionBankService`,
  `PoolService` and binds `BANK_ITEM_REPOSITORY`/`POOL_REPOSITORY`/`ATTEMPT_SELECTION_REPOSITORY`;
  exports `PoolService` (for the 017 take view / 018 submit draw) and `QuestionBankService`; register in
  `AppModule`. [ASSESS-DEPTH]
- [ ] T061 [wire] `RubricsModule` in `apps/api/src/modules/rubrics/rubrics.module.ts`: imports
  `AuthModule` + `CoursesModule`; provides `RubricsService`, binds `RUBRIC_REPOSITORY`; exports
  `RubricsService` (for `GradingModule`); register in `AppModule`. [ASSESS-DEPTH]
- [ ] T062 [wire] Wire `GradingModule` to import `RubricsModule` + `AssessmentsModule`, provide
  `PrismaRubricAssessmentRepository`, bind the `RubricGradeFinalized` outbox + `AuditRecordPort`, and
  wire `PoolService.drawForAttempt` into the 017 take view + 018 submit path so pool sections resolve to
  the attempt's `AttemptSelection`. [ASSESS-DEPTH]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 SNAPSHOT-IMMUTABILITY: a `Question` snapshotted from a bank item is a copy; later
  `BankItemVersion` appends never mutate it — only an explicit draft-only `resync` re-copies (FR-004).
- [ ] INV-2 VERSION-MONOTONICITY: `BankItemVersion.versionNumber` strictly increasing per item;
  `(bankItemId, versionNumber)` unique; versions append-only (never updated/deleted).
- [ ] INV-3 POOL-SUFFICIENCY: an assessment with a pool section is usable only when eligible item count
  ≥ `drawCount`; otherwise `PoolShortfallError` (409) with the shortfall (FR-006).
- [ ] INV-4 DRAW-FIXED-PER-ATTEMPT: `AttemptSelection` written once per `(submission, pool)` and never
  re-sampled; re-opening the take view returns the same selection (FR-007).
- [ ] INV-5 ONE-RUBRIC-GRADE: `(tenantId, submissionId, rubricId)` unique on `RubricAssessment`;
  re-grading overwrites criterion scores + submission grade, never appends (FR-016).
- [ ] INV-6 ONE-LEVEL-PER-CRITERION: `(rubricAssessmentId, criterionId)` unique; a rubric grade finalizes
  only when every criterion has exactly one level, else `RubricIncompleteError` (409) (FR-013).
- [ ] INV-7 IDEMPOTENT-RE-GRADE: `scoreQuestion`/`scoreRubric` deterministic on recorded answers + level
  choices; integer fixed-point keeps re-grade value exactly equal across retries (FR-016/SC-007).
- [ ] INV-8 ANSWER-KEY-WITHHELD: the learner take view never exposes `correctAnswers`, numeric
  tolerances/expected values, or match keys for any kind (FR-010, Art. II INV-1).
- [ ] INV-9 NO-GRADE-BEFORE-SUBMISSION: rubric grading loads the submission first and throws
  `NotFoundError` if absent — preserves the 019/Art. II GATE invariant.
- [ ] INV-10 TENANT-ISOLATION: every bank/pool/rubric/selection read/write filters by `tenantId`; a read
  under a different org sees nothing (FR-002/SC-008).
- [ ] INV-11 OWNER-ONLY: authoring bank items/pools/rubrics and rubric grading require the course owner /
  org-admin, enforced in the application layer (FR-015).
