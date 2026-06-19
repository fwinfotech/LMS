# Feature Specification: Assessments & Quizzes

**Feature ID:** `017-assessments-quizzes`
**Status:** Implemented
**Inputs:** `speckit-prompts/017-assessments-quizzes/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Instructors author quizzes/assessments attached to a course they own, build them from several
question kinds with point values, set a timezone-correct deadline and attempt rules (time limit,
attempts, shuffle), and publish them; enrolled learners receive a take view of a published
assessment in which the correct answers are never revealed — so a course can measure what learners
have actually learned.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want to author an assessment attached to one of my courses with a
  title and a set of questions of different kinds, so that learners have something meaningful to take.
  - Acceptance (Given/When/Then):
    - Given I own a course, when I create an assessment and set its questions, then the assessment is
      saved as a draft tied to that course and exposes the number of questions.
    - Given a draft assessment, when I add a single-choice, multiple-choice, true/false, or short-text
      question with its prompt, point value, and (for choice kinds) options, then the question is
      stored with a stable position.
    - Given a choice-based question, when I save it without a valid correct option, then the system
      prevents me and explains that a gradable choice question needs at least one correct option.

- **P2:** As an instructor, I want to set a deadline and attempt rules (time limit, allowed attempts,
  and whether questions/options are shuffled), so that the assessment is fair and consistent.
  - Acceptance (Given/When/Then):
    - Given I set a deadline, when I enter a date and time, then the system records the exact absolute
      moment unambiguously and every learner sees that same moment in their own local time.
    - Given I set a time limit and a maximum number of attempts, when I publish, then those rules are
      stored on the assessment and exposed to learners.
    - Given I refuse to publish, when the assessment has no questions, then the system blocks publish
      and explains that at least one question is required.

- **P3:** As an enrolled learner, I want to open a published assessment, so that I can see its
  questions and prepare to take it without ever seeing the answer key.
  - Acceptance (Given/When/Then):
    - Given a published assessment for a course I am enrolled in, when I open the take view, then I see
      the title, deadline, time limit, attempts, and each question's prompt and options — but never the
      correct answers.
    - Given an assessment that is not published, when I try to open the take view, then it is reported
      as not found.
    - Given a published assessment for a course I am not enrolled in, when I try to open the take view,
      then access is refused.

## Functional requirements

- **FR-001:** The system MUST let an instructor create an assessment that belongs to exactly one course
  the instructor owns, with a title and a draft/published state.
- **FR-002:** The system MUST support questions of these kinds: single-choice, multiple-choice,
  true/false, and short free-text. *(long free-text from the source prompt was not implemented in this
  slice — inferred from code)*
- **FR-003:** The system MUST let an instructor set the full ordered question list while the assessment
  is a draft, each question carrying a kind, a prompt, a point value, and (for choice kinds) its options
  and which option(s) are correct; questions receive a stable position from their order.
- **FR-004:** The system MUST prevent a choice-based question from being saved without a valid correct
  option (single-choice needs exactly one; multiple-choice needs at least one; true/false needs a 0/1
  answer; short-text needs at least one acceptable answer).
- **FR-005:** The system MUST expose the number of questions for an assessment.
- **FR-006:** The system MUST let an instructor set a single deadline and MUST record that deadline as
  an unambiguous absolute instant, presenting it to each person in that person's own local time.
- **FR-007:** The system MUST let an instructor define attempt rules: an optional time limit, a maximum
  number of attempts (default 1), and whether questions/options are shuffled per learner (default off).
- **FR-008:** The system MUST prevent publishing an assessment that has no questions and MUST explain
  what is missing. *(A "total points must be > 0" publish gate from the source prompt was not
  implemented — inferred from code.)*
- **FR-009:** The system MUST refuse to edit the question set of an assessment once it is published; the
  instructor must unpublish first.
- **FR-010:** The system MUST allow a learner to open a take view only when the assessment is published
  and the learner is enrolled in its course; an unpublished assessment is reported as not found.
- **FR-011:** The system MUST never serialize correct answers to a learner; the take view strips the
  answer key from every question.
- **FR-012:** The system MUST expose the deadline, time limit, and attempt count in the learner take
  view, and signal whether the deadline has already passed.
- **FR-013:** The system MUST keep every assessment and question isolated to the organization that owns
  the course, with no cross-organization visibility.
- **FR-014:** The system MUST write an append-only audit record when an assessment is published.

> *(inferred / deferred)* The source prompt's timed-attempt lifecycle — starting and finishing
> attempts, per-attempt countdown, auto-close on expiry, idempotent attempt start/finish, per-learner
> shuffle execution, and answer capture — was **not** built in this module. Answer capture and the
> submission lifecycle are owned by feature **018-submissions**; grading by **019-grading-workflows**.
> See `research.md`.

## Key entities (plain-language business concepts)

- **Assessment:** a quiz/test belonging to one course; has a title, draft/published state, a deadline,
  attempt rules (time limit, max attempts, shuffle), and an ordered set of questions.
- **Question:** one item within an assessment; has a kind, a prompt, a point value, a position, and (for
  choice kinds) options and a record of which are correct. The correct answers are author-only.
- **Attempt rules:** the constraints governing how an assessment may be taken — time limit, maximum
  attempts, and shuffle flag — stored on the assessment itself.
- **Deadline:** the moment an assessment is due, recorded as an absolute instant and shown to each
  person in their own local time.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An instructor can author and publish an assessment with at least 4 questions across at
  least 3 question kinds without leaving the authoring flow.
- **SC-002:** A deadline set by an instructor is shown to learners in 2 different time zones such that
  both see the same absolute moment, with 0 cases of divergence from the instructor's intended moment.
- **SC-003:** A learner take view returns the correct answers in 0% of responses across all question
  kinds.
- **SC-004:** A choice question with no valid correct option is rejected in 100% of cases with a clear
  message.
- **SC-005:** An assessment with no questions is blocked from publishing in 100% of cases.
- **SC-006:** An assessment authored under one organization is visible to a different organization in 0%
  of cases.
- **SC-007:** An unpublished or non-enrolled access to a take view is refused in 100% of cases.

## Assumptions

- Assumes feature **011 (Courses management)** is delivered — provides the course, ownership, and the
  draft→published lifecycle pattern.
- Assumes feature **015 (Enrollments)** is delivered — provides the enrollment check that gates the
  learner take view.
- Assumes feature **007 (i18n/localization)** is delivered — provides per-person time-zone rendering and
  the store-absolute-instant / show-local-time policy used by the deadline.
- The timed-attempt lifecycle and answer capture are owned by later features (018 submissions, 019
  grading); this feature stops at authoring, attempt rules, the timezone-aware deadline, and the
  enrolled-learner take view.
- Defaults: a single deadline per assessment; attempts default to a maximum of 1 with no time limit;
  shuffle defaults to off.

**Implements** ASMT; **satisfies** Articles II, XV.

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
