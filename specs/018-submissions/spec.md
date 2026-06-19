# Feature Specification: Submissions

**Feature ID:** `018-submissions`
**Status:** Implemented
**Inputs:** `speckit-prompts/018-submissions/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

A learner hands in an assessment attempt — typed answers and/or cleared file uploads — and the platform
captures that submission exactly once as the single, durable record of the attempt, so a submission
always exists before anyone grades it, resubmission follows the assessment's attempt rules, and tapping
submit twice never loses work or creates duplicates.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want to submit my answers to an assessment I am taking, so that my work
  is captured and ready to be graded.
  - Acceptance (Given/When/Then):
    - Given an open attempt at an assessment for a course I am enrolled in, When I submit my answers
      before the due time and within the attempt's time limit, Then a submission is created in a
      submitted state, my captured answers are stored against it, and I see a confirmation showing what
      was submitted and when.
    - Given I have already submitted this attempt, When I submit it again with the same submit request,
      Then no second submission is created, my first submission is unchanged, and I see the same result.
    - Given the due time has passed or the attempt's time limit has elapsed, When I try to submit, Then
      the request is refused with a clear, machine-readable reason unless late submission is permitted,
      and no submission is created when it is refused.

- **P2:** As a learner, I want to submit files as part of my answer (e.g. a document or image for an
  assignment-style question), so that I can hand in work that is not just typed text.
  - Acceptance: Given a question that accepts a file answer, When I attach a file that has been uploaded
    and cleared as safe and I submit, Then the file is recorded as my answer; Given the attached file
    has not yet cleared its safety check, When I submit, Then the submission is refused, and an unsafe
    file is never accepted as an answer.

- **P3:** As a learner, I want to resubmit an assessment when the rules allow more than one attempt, so
  that I can improve on a previous submission within the permitted limits.
  - Acceptance: Given the assessment allows N attempts and I have used fewer than N, When I start and
    submit a new attempt, Then a new submission is created and the previous one is retained as history;
    Given I have used all permitted attempts, When I try to submit again, Then the request is refused
    with a clear reason and no new submission is created.

## Functional requirements

- **FR-001:** The system MUST allow a learner to submit only for an assessment belonging to a course the
  learner is currently enrolled in, refusing the submission otherwise.
- **FR-002:** The system MUST capture a submission exactly once per attempt: repeated submit requests for
  the same attempt MUST produce at most one submission and MUST NOT alter the first.
- **FR-003:** The system MUST record, for each submission, the learner, the assessment, the attempt it
  belongs to, the organization, the moment it was submitted, and the captured answers.
- **FR-004:** The system MUST store a captured answer appropriate to each question type — a chosen
  option (or options) for choice questions, typed text for text questions, and a reference to a cleared
  file for file-answer questions. *(Implemented as a uniform answer entry of `questionId` + an ordered
  list of selected option indices or text values, plus a separate list of cleared file references.)*
- **FR-005:** The system MUST guarantee that a submission exists and is in a final submitted state
  before it can be graded; nothing may grade an attempt that has not been submitted.
- **FR-006:** The system MUST prevent submission after the assessment's due time or after the attempt's
  time limit has elapsed, unless the late-submission policy explicitly permits it. *(Implemented default:
  on-time-only — a past-due assessment is closed and refused; late acceptance is not enabled.)*
- **FR-007:** The system MUST enforce the assessment's resubmission rules: refuse a new submission once
  the permitted number of attempts is used, and retain prior submissions as history rather than
  overwriting them. *(Implemented default: maximum-attempts as configured on the assessment; all prior
  attempts retained.)*
- **FR-008:** The system MUST accept a file as an answer only after it has been confirmed safe, and MUST
  never accept a file that has failed or not yet completed its safety check.
- **FR-009:** The system MUST reject a submission whose answers do not conform to the assessment's
  structure with a clear, machine-readable reason, and MUST NOT create a partial submission when it
  rejects.
- **FR-010:** The system MUST ensure each submission belongs to exactly one organization and MUST never
  allow a person in one organization to read, alter, or submit within another organization's assessments.
- **FR-011:** The system MUST make a learner's own submitted answers and status visible to that learner,
  and MUST make all of an assessment's submissions visible only to those authorized for that
  assessment's course (the owning instructor or an organization admin).
- **FR-012:** The system MUST treat a submission's content as final once submitted: after submission the
  captured answers for that attempt MUST NOT change; corrections happen only through a permitted new
  attempt.
- **FR-013:** The system MUST announce that a submission has been received so downstream activities
  (grading, notifications) can react, without the submit flow depending on those activities completing.
- **FR-014:** The system MUST consent-gate any submission flow that captures a person's personal data,
  refusing the flow when the required consent is absent. *(inferred: enforced upstream — the submit path
  captures answers/file references, not direct PII, so no per-route consent gate is wired in this slice.)*
- **FR-015:** The system MUST evaluate a submission's timing relative to the due time in a timezone-aware
  way so on-time-versus-late status is determined correctly regardless of where the learner is.
  *(Implemented via the timezone-aware due date owned by feature 017; this slice reads the closed flag.)*

## Key entities (plain-language business concepts)

- **Submission:** the durable record of one learner's handed-in attempt at one assessment within one
  organization; has a status (submitted → grading → graded), the moment it was submitted, captured
  answers, and referenced cleared files; never graded before it exists; retained as history when
  superseded by a later attempt.
- **Attempt:** a single permitted try at an assessment by a learner, governed by the assessment's rules
  (how many tries, time limit, due time); a submission belongs to exactly one attempt, identified by an
  attempt number.
- **Captured Answer:** the learner's response to one question — a selected option (or options) or typed
  text — keyed by question; belongs to one submission.
- **File Answer:** a reference to a previously uploaded, safety-cleared file used as part of the answer,
  usable only once the file is confirmed safe.
- **Submission Receipt:** the confirmation a learner receives showing what was submitted, the attempt
  number, status, and when — returned for the learner's own submissions.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** Submitting the same attempt repeatedly results in exactly 1 submission, with no lost or
  duplicated answers.
- **SC-002:** 100% of grading attempts find a submission already in place; across the suite, 0 attempts
  are graded before a submission exists.
- **SC-003:** 100% of submission attempts after the due time / elapsed limit are refused (or recorded as
  late where policy allows), and 0 such submissions are silently accepted as on-time.
- **SC-004:** 0 file answers are accepted from files not confirmed safe across the suite.
- **SC-005:** 0 cross-organization submission reads or writes succeed across the suite.
- **SC-006:** 95% of submit actions for typed answers complete and return a confirmation within 2 seconds.
- **SC-007:** After submission, 100% of attempts to alter the already-submitted answers for that attempt
  are refused.
- **SC-008:** A learner can review exactly what they submitted, and when, in no more than 2 steps from
  their assessment.

## Assumptions

- Assumes feature 017 (assessments & quizzes) is delivered — provides the assessment definition, question
  types, attempt rules, time limit, and timezone-aware due date the submit flow honors (read via
  `getForLearner`, which itself enforces published + enrolled).
- Assumes feature 015 (enrollment & access) is delivered — confines submission to enrolled learners and
  scopes organization access.
- Assumes feature 003 (jobs & events foundation) is delivered — provides the transactional outbox that
  announces `SubmissionReceived`.
- Assumes feature 013 (files & media) is delivered — provides safety-scanned uploads that file answers
  reference; a file is usable only once confirmed safe (checked via the media availability port).
- Assumes feature 001 (API platform) is delivered — typed error model, rate limiting, `/v1`, audit-write.
- Default policy: maximum-attempts as configured on the assessment, on-time-only submission; late and
  per-question-type-specific capture remain open. [NEEDS CLARIFICATION: late-submission policy;
  whether latest or highest attempt counts.]

**Implements** SUB; **satisfies** Articles II, X, XVIII.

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
