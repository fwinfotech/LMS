# Feature Specification: Grading Workflows

**Feature ID:** `019-grading-workflows`
**Status:** Implemented
**Inputs:** `speckit-prompts/019-grading-workflows/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Received submissions are turned into grades — automatically where the question type can be scored
objectively, and through a human review step otherwise — so that learners reliably receive accurate
results for their work; an instructor may grade only submissions belonging to their own courses, a
grading attempt can be safely re-run without producing a second or different result, and a grade can
only ever exist against a submission that was actually received.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want a submission to be graded automatically wherever its question
  type can be scored objectively, so that learners get fast results and I only spend time on the parts
  that need judgment.
  - Acceptance (Given/When/Then):
    - Given a received submission to one of my courses containing objectively-scorable answers, When
      grading runs, Then each answer is scored against its correct answer, an overall result is computed,
      and the grade is recorded on the submission ready for the learner.
    - Given a submission that does not yet exist (was never received), When anything attempts to grade
      it, Then grading is refused and no grade is created.
    - Given the same submission is sent for grading more than once (for example after a retry), When
      grading runs again, Then exactly one grade results and its value is unchanged — grading produces
      the same outcome no matter how many times it is run.

- **P2:** As an instructor, I want to manually grade the answers that cannot be scored automatically and
  record a result, so that learners receive a complete, deliberate grade.
  - Acceptance (Given/When/Then):
    - Given a submission to my own course with answers requiring judgment, When I grade it, Then I can
      assign an overall score (defaulting the maximum to the assessment's total points) and add feedback,
      and the result is recorded against the submission.
    - Given a submission belonging to a course I do not own, When I attempt to grade it, Then the action
      is refused.

- **P3:** As an instructor, I want to retry a grading attempt that got stuck or needs to be re-run, so
  that nothing remains ungraded and re-running never double-counts.
  - Acceptance (Given/When/Then):
    - Given a grading attempt that has stalled or whose inputs changed, When I retry it, Then it is
      re-attempted safely and still results in at most one grade for the submission with no double-scoring.

## Functional requirements

- **FR-001:** The system MUST NOT create or compute a grade for a submission that has not been received;
  a grade may exist only for an existing submission.
- **FR-002:** The system MUST automatically score every answer whose question type can be objectively
  evaluated, comparing it to the defined correct answer and computing an overall result for the
  submission. *(inferred from code: objectively-scorable types are single-select, multi-select,
  true/false — scored by set-equality, order-insensitive — and short text — scored case- and
  whitespace-insensitive; a missing answer is treated as incorrect.)*
- **FR-003:** The system MUST record each computed grade against the submission, capturing the earned
  score, the maximum score, and optional feedback, and marking the submission as graded.
- **FR-004:** The system MUST allow the owning instructor (and an organization administrator) to manually
  assign an overall score and feedback to a submission, defaulting the maximum score to the assessment's
  total points when not supplied. *(inferred: scoring is an overall numeric score plus optional free-form
  feedback; a structured rubric is not implemented — see Assumptions.)*
- **FR-005:** The system MUST restrict grading and retrying to the instructor who owns the submission's
  course (and organization administrators), and MUST refuse these actions for anyone else.
- **FR-006:** The system MUST process grading against an existing submission only, loading the submission
  first and refusing if it is absent.
- **FR-007:** The system MUST be safe to re-run for the same submission: repeated grading attempts MUST
  result in exactly one grade with a value determined solely by the submission's answers and the
  assessment's correct answers (no duplicate grades, no double-counted points).
- **FR-008:** The system MUST allow an authorized grader to retry a grading attempt, and the retry MUST
  re-grade rather than create a second grade.
- **FR-009:** The system MUST ensure every grade belongs to exactly one organization and MUST never
  expose or allow modification of a grade across organizations.
- **FR-010:** The system MUST record sensitive grading actions (grade finalization) so they can later be
  reviewed.

> Source-prompt requirements NOT yet realized in this slice are tracked as gaps (see Assumptions and
> `tasks.md`): a separate draft→finalized state machine with learner-visibility gating (FR-003/005/006 of
> the source prompt), a persisted grading queue with waiting-time/attempt reporting (FR-010 source),
> regrade of a finalized grade (FR-012 source), a `GradeCalculated` outbox announcement (FR-013 source),
> background/queued execution off the request path (FR-008 source), and the instructor/learner UIs.

## Key entities (plain-language business concepts)

- **Grade:** the result computed for one submission; carried directly on the submission record as an
  earned score, a maximum score, optional feedback, who graded it, and when. A submission has at most one
  grade (the grade is part of the submission), which structurally guarantees one-grade-per-submission.
- **Grading attempt:** the act of grading a submission — automatic (score objective answers) or manual
  (record an overall score and feedback). Re-running it is a retry and is idempotent.
- **Auto-scoring rule:** the per-question-type policy deciding how an answer is compared to its correct
  answer (selection types by set-equality; short text by normalized string match).
- **Grade record (audit):** the append-only trail entry written when a grade is finalized, capturing the
  actor, the submission, and the score/maximum.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 0 grades ever exist for a submission that was never received.
- **SC-002:** 100% of submissions composed of objectively-scorable answers receive a computed grade with
  no manual step required.
- **SC-003:** A single submission results in exactly 1 grade even when grading is run or retried up to 5
  times in quick succession.
- **SC-004:** 100% of attempts by a non-owning, non-administrator user to grade or retry are refused.
- **SC-005:** 0 grades are ever visible to, attributable to, or modifiable by an organization other than
  the one that owns them.
- **SC-006:** An instructor can grade or retry a specific submission in a single action.

## Assumptions

- Assumes feature 018 (submissions) is delivered — provides received submissions and the
  no-grade-before-it-exists safety invariant; this feature records grades by applying them to an existing
  submission and never creates a grade for a non-existent one.
- Assumes feature 017 (assessments & quizzes) is delivered — provides question types, correct answers,
  and the per-assessment total points used as the default maximum score.
- Assumes feature 015 (enrollments & access) and 008 (auth, identity & authorization) are delivered —
  provide enrollment linkage and the instructor-owns-course resource-scoped check with admin override.
- Assumes feature 006 (tenancy & organizations) is delivered — provides the organization a grade is
  scoped to.
- Assumes feature 001/009 audit foundation is delivered — provides the append-only audit record port.
- **Implemented default:** every question type carries defined correct answers and is auto-scored;
  "manual" grading is an overall score/feedback override (free-form, no structured rubric). A separate
  draft/finalized visibility state, regrade-of-finalized, a persisted grading queue, queued background
  execution, and the `GradeCalculated` outbox announcement described in the source prompt are **not**
  implemented in this slice. `[NEEDS CLARIFICATION carried from source: exact auto vs manual type split;
  whether a structured rubric is required; regrade policy and history retention.]`

**Implements** GRD; **satisfies** Articles II, V, VII, XII.

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.
