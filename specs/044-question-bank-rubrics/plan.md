# Implementation Plan: Question Banks & Rubric Grading

**Feature ID:** `044-question-bank-rubrics`
**Inputs:** `speckit-prompts/044-question-bank-rubrics/plan.md` · spec: `specs/044-question-bank-rubrics/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(Author/grader UI — bank browser, pool
  config, rubric grid, rubric grading console — lands on the web teacher surface; this slice ships the
  `apps/api` contract the UI consumes. No UI is built here.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), `@nestjs/swagger`,
  `@repo/shared-kernel` (`Clock`/`IdGenerator`, `ForbiddenError`/`NotFoundError`/`ValidationFailedError`/
  `InvalidStateTransitionError`, `AuditRecordPort`), `@repo/jobs` (transactional outbox via
  `appendToOutbox`). Extends the built `AssessmentsService` (017) and `GradingService` (019); reads the
  `Submission` answers (`AnswerEntry`) captured by 018; authorizes through `CoursesService.get`
  (course owner/admin) exactly as 017/019 do.
- **Storage:** PostgreSQL — new models `BankItem`, `BankItemVersion`, `Pool`, `PoolItem`, `Rubric`,
  `RubricCriterion`, `RubricLevel`, `RubricAssessment`, `RubricCriterionScore`, `AttemptSelection`; the
  existing `Question` model gains snapshot/version-link columns and the catalog widens
  (`numeric`/`matching`/`fill_blank`/`long_text`/`file_upload`); `Assessment` gains
  `negativeMarking` and `requireRubric` flags plus a `PoolSection`. All carry `tenant_id` with
  tenant-aware indexes. Raw SQL only for the random pool draw at attempt start (server-side ordering).
- **Testing:** Vitest — unit (per-kind partial-credit `scoreQuestion` proportional rules + negative-marking
  floor; rubric `scoreRubric` weighted sum; pool-sufficiency check; new-kind `validateQuestion`),
  integration (snapshot-on-add + re-sync to a new bank version, pool draw fixed-per-attempt, rubric grade
  idempotent re-grade, cross-tenant isolation on bank/pool/rubric), invariants-gate (no-grade-before-
  submission still holds for rubric grades; cross-tenant bank/pool/rubric isolation; answer-key withheld
  for every new kind). Contract coverage via the shared OpenAPI emit + regenerated `@repo/api-client`.
- **Target Platform:** api (NestJS — new `modules/question-bank` and `modules/rubrics`; extensions to
  `modules/assessments` and `modules/grading`).
- **Project Type:** SpecKit "Web application" structure; this slice touches `apps/api` only (the authoring
  and rubric-grading UI ships on the web teacher surface later, over `@repo/api-client`).
- **Performance Goals:** bank list/search p95 < 300ms; pool draw at attempt start p95 < 250ms for a pool of
  ≤ 500 items drawing ≤ 100; rubric grade finalize p95 < 400ms; partial-credit auto-grade of a 200-question
  attempt p95 < 500ms (pure, in-process).
- **Constraints:** tenant isolation (IV) on every bank/pool/rubric/selection query — bank, pool, and rubric
  are org-scoped, never cross-org (FR-002/SC-008); resource-scoped authz in the application layer (V) —
  authoring + rubric grading restricted to course owner / org-admin via `CoursesService.get` (FR-015);
  domain-enforced invariants — snapshot-on-add immutability (FR-004), pool sufficiency N ≤ |pool|
  (FR-006), one rubric grade per submission / idempotent re-grade (FR-016, Art. II), partial-credit floored
  at 0 unless negative marking opted in (FR-011), answer key withheld in the take view for all kinds
  (FR-010, Art. II INV-1); append-only audit on rubric finalize + score override (FR-017, Art. II/IX);
  typed errors 403 (not owner) / 409 (pool-shortfall / rubric-incomplete) / 422 (validation) / 404; `/v1`;
  `Idempotency-Key` on the non-idempotent rubric-create/version POSTs; timestamps stored UTC. No net-new
  learner PII beyond 017/018, so no extra consent gate.
- **Scale/Scope:** a bank of ~10k items per org; pools of ≤ 500 items drawing ≤ 100; rubrics of ≤ 20
  criteria × ≤ 6 levels; assessments referencing ≤ 200 questions (017 boundary retained); graders
  finalizing tens of rubric grades per session.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Scoring rules (partial-credit per-kind, rubric weighting) and
      snapshot/version/pool invariants live in the domain (`scoreQuestion`, `scoreRubric`,
      `BankItem.newVersion`, `Pool.assertSufficient`), not controllers or DB constraints (Art. II); use
      cases stay pure — no HTTP/SQL/Redis in `QuestionBankService`/`RubricsService`/the extended
      `GradingService` (Art. III); every bank/pool/rubric/selection query carries `tenant_id` (Art. IV);
      owner/admin authz reuses `CoursesService.get` in the application layer (Art. V); rubric finalize +
      override write append-only hash-chained `AuditRecord`s (Art. II/IX); Prisma for CRUD/tx, raw SQL only
      for the random draw (Art. IX); typed errors + `/v1` + `Idempotency-Key` on non-idempotent POSTs
      (Art. X); contract-first via `@nestjs/swagger` → regenerated `@repo/api-client` (Art. XI).
- [x] Gate 2 (post-design): re-checked. Snapshot-on-add (FR-004) means a published assessment's questions
      are immutable copies — no constitution conflict (it strengthens Art. II fairness). The attempt-bound
      pool selection (FR-007) reuses the `Submission`/attempt grain from 018 (no new attempt aggregate).
      Deviations (no separate `GradeCalculated` outbox event — consistent with 019; partial-credit scores
      stored as integers via points×100 fixed-point to avoid float drift; pool draw uses Postgres
      `ORDER BY random()` rather than an app-side shuffle) recorded in Complexity Tracking — all are
      scope/technique choices, not violations.

## Design notes

- **data-model.md:** entities `BankItem` + `BankItemVersion` (org-scoped, versioned), `Pool` + `PoolItem`
  (tag- or explicit-set-backed), `Rubric` + `RubricCriterion` + `RubricLevel`, `RubricAssessment` +
  `RubricCriterionScore` (the per-submission grading record), `AttemptSelection` (the pool draw bound to a
  submission attempt); extended `Question` (snapshot columns + `bankVersionId` link + widened `type` +
  per-kind `correctAnswers` shapes + `weight`); extended `Assessment` (`negativeMarking`, `requireRubric`,
  optional `PoolSection`). Value objects: `scoreQuestion` (per-kind proportional credit, negative-marking
  floor), `scoreRubric` (weighted level sum), `PoolDraw`. Invariants: snapshot immutability,
  pool-sufficiency, one rubric grade per submission, partial-credit bounds, answer-key withheld. Events:
  `BankItemVersioned`, `RubricGradeFinalized` (via the 003 outbox). Prisma blocks + tenant-aware indexes +
  migration (incl. `migrations-extra/append_only.sql` coverage for the audit path — reused, not re-added).
- **contracts/:** REST routes under `/v1` — bank CRUD + tag search (`/v1/question-bank/items`), add-to-
  assessment (`POST /v1/assessments/:id/questions/from-bank`), re-sync (`POST …/resync`), pool config on a
  section (`PUT /v1/assessments/:id/pool-section`), rubric CRUD (`/v1/rubrics`), attach rubric
  (`POST /v1/assessments/:id/rubric` / `…/questions/:qid/rubric`), and rubric grading
  (`POST /v1/grading/submissions/:id/rubric-grade`). Typed errors: 403 not-owner, 409 pool-shortfall /
  rubric-incomplete, 422 validation, 404 not-found. `Idempotency-Key` on rubric-create and bank-version
  POSTs. OpenAPI 3.1; `@repo/api-client` regenerated.
- **application:** `QuestionBankService` (create/edit/tag/search bank items; `newVersion` on edit;
  `addToAssessment` snapshots the current version onto a draft `Question`; `resyncQuestion` to latest
  version while draft), `PoolService` (`configureSection` with `assertSufficient`; `drawForAttempt`
  fixed-per-attempt), `RubricsService` (CRUD + attach), and an extended `GradingService.rubricGrade`
  (loads submission → owner authz via `AssessmentsService.getForAuthor` → validates one level per criterion
  → `scoreRubric` → `applyGrade` → audit). Auto-grade switches `gradeAnswers` to the per-kind
  `scoreQuestion`. Transactional boundaries on snapshot/version writes and on the attempt draw. No
  HTTP/SQL/cache in services.
- **infrastructure:** `PrismaBankItemRepository`, `PrismaPoolRepository`, `PrismaRubricRepository`,
  `PrismaAttemptSelectionRepository` (raw SQL `ORDER BY random() LIMIT n` for the draw, persisted once per
  attempt). `RubricGradeFinalized` appended via `appendToOutbox` in the grade tx. Reuses the
  `Submission.applyGrade` path (018) and the 019 `AuditRecordPort` binding.
- **presentation:** thin `QuestionBankController`, `PoolController` (folded into assessments), `RubricsController`,
  and the extended `GradingController`; all under `JwtAuthGuard`; principal supplies tenant + actor; DTOs
  validated with `ValidationPipe` (`whitelist`/`forbidNonWhitelisted`); `Idempotency-Key` on rubric/version
  POSTs.
- **frontend:** none in this slice — the bank browser, pool-section editor, rubric-grid builder, and the
  per-criterion rubric grading console ship on the web teacher surface later over `@repo/api-client` +
  `@repo/design-tokens`/`@repo/ui-web`, with TanStack Query owning server state.
- **observability:** bank search, pool draw, and rubric finalize inherit the platform correlation-ID
  logging; `RubricGradeFinalized` carries `{ submissionId, rubricId, score, maxScore }` (no PII); grading
  latency SLO (Art. XIII) covers the rubric path.
- **quickstart.md:** author a bank item, add it to a draft assessment (snapshot), edit the bank item
  (new version) and re-sync the draft; configure a pool section drawing N (and prove the N>|pool| 409);
  two learners draw distinct fixed selections; partial-credit a multi-select; build a rubric and finalize a
  rubric grade twice (idempotent); confirm cross-org isolation and non-owner refusal.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Snapshot-on-add copies bank content onto `Question` (vs. a live FK reference) | The clarified decision (FR-004) requires bank edits to never silently alter assessments — especially published ones learners have seen; a snapshot is the fairness/integrity guarantee | A live reference would mutate in-flight assessments on every bank edit, breaking fairness and the answer-key learners already saw |
| `BankItemVersion` immutable-version chain rather than in-place edits | Re-sync to "the latest version" (FR-004) and audit of what an assessment was published with both need addressable historical versions | In-place edits lose the prior content a draft might still want and the version a published assessment is pinned to |
| Partial-credit stored as integer points×100 (fixed-point), not float | Proportional kinds (multi-select/matching/multi-blank) yield fractions; integer cents avoid float drift in the idempotent re-grade equality (FR-016/SC-007) | Floats make "exactly one unchanged grade on re-grade" fragile under rounding |
| Pool draw via Postgres `ORDER BY random() … LIMIT n` (raw SQL), persisted to `AttemptSelection` once | FR-007 mandates sample-once-fixed-per-attempt; persisting the drawn ids binds answers correctly across refreshes; raw SQL keeps the draw a single round-trip (Art. IX permits raw SQL for hot/locking paths) | App-side shuffle of all ids is heavier and still must persist the result; re-sampling per view violates FR-007 |
| No separate `GradeCalculated`/partial-credit outbox event | Consistent with 019 (no grading event); downstream needs only the finalized grade on `Submission`; `RubricGradeFinalized` is emitted for the audit/notification path | Emitting an extra event with no distinct consumer adds outbox surface for no benefit |
| Pool section is one section per assessment (not arbitrarily many) | Spec models "an assessment section backed by a pool draws N"; one pool section plus the existing fixed questions satisfies P2/SC-002 | Multi-section pools add ordering/weight composition with no acceptance scenario in this release; deferred |
| Negative marking is an assessment-level flag, not per-question | FR-011 scopes the opt-in "per assessment"; a single flag matches the clarification and India-market default-off expectation | Per-question negative marking is unspecified and adds author surface with no scenario |
