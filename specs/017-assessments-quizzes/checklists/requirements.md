# Checklist: Requirements — Assessments & Quizzes

**Feature ID:** `017-assessments-quizzes`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-014) has at least one acceptance scenario.
- [x] Every success criterion (SC-001…SC-007) is measurable and verified by a test or observable
  behavior (SC-002 timezone via stored UTC instant rendered per learner; SC-003 answers-withheld;
  SC-004 choice-needs-correct-option; SC-005 publish-needs-questions; SC-006 cross-tenant; SC-007
  unpublished/non-enrolled refused).
- [x] [NEEDS CLARIFICATION] markers from the source prompt are resolved or tracked: question-kind scope
  (long_text not built), and late-attempt/deadline policy (attempt lifecycle deferred to 018) are
  recorded in spec.md and plan.md Complexity Tracking.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every repo call is tenant-scoped; cross-tenant access returns not-found
  (INV-2).
- [x] Security & authz (Art. V): author actions gated by `CoursesService.get` (owner/admin); learner
  take gated by `EnrollmentsService.isEnrolled`; correct answers never serialized to a learner.
- [x] Privacy/consent (Art. VI): no new personal-data flows; learner identity carried via principal only.
- [ ] Async/events (Art. VII/XIV): domain events emitted (`AssessmentCreated`/`AssessmentPublished`);
  outbox/subscriber consumption is a downstream concern (021 notifications). *(N/A in this slice)*
- [x] API semantics (Art. X): `/v1` versioned routes; typed validation errors (422), authz (403),
  not-found (404). *(Idempotency-Key/pagination apply to attempt POSTs deferred to 018.)*
- [x] Contract-first (Art. XI): routes documented in `contracts/routes.md`; controller is OpenAPI-tagged
  (`@ApiTags('assessments')`).
- [x] Clean/Hexagonal (Art. XII): `Assessment`/`Question` domain is framework-free; infra behind
  `AssessmentRepository`; thin controller.
- [ ] Frontend/a11y (Art. XVI/XIX): web authoring + take-quiz UI deferred — not built in this slice.
- [x] Audit (Art. II/IX): assessment publish writes an append-only audit record.

## Tests (Art. XX)
- [x] Unit (domain/use-cases) present and passing (`assessments.domain.test.ts`).
- [x] Integration (repos/adapters) present and passing (`assessment.invariant.test.ts`).
- [x] ≥1 safety-invariant test in `test:invariants:gate` (answers-withheld + cross-tenant + publish gate).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
