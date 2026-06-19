# Feature Specification: Progress Tracking

**Feature ID:** `016-progress-tracking`
**Status:** Implemented
**Inputs:** `speckit-prompts/016-progress-tracking/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

As a learner works through a course, the system records which lessons they complete, computes how far
they are through the course, and exposes a trustworthy completion signal — so learners always know
their standing and downstream capabilities (certificates, prerequisite gating) can rely on a single
source of truth.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want my completion of each lesson recorded as I finish it, so that I
  have a reliable record of what I have done in a course.
  - Acceptance (Given/When/Then):
    - Given I am enrolled in a course and viewing a lesson, When I mark it complete, Then the lesson
      is recorded as completed for me with the moment it happened.
    - Given a lesson I have already completed, When the same completion is recorded again, Then my
      record is unchanged — no duplicate completion is created and the original moment is preserved.
    - Given a lesson in a course I am not enrolled in, When a completion is recorded for me, Then it
      is refused.

- **P2:** As a learner, I want to see how far I am through a course, so that I can gauge my standing
  and stay motivated.
  - Acceptance (Given/When/Then):
    - Given I have completed some of a course's countable lessons, When I view the course, Then I see
      my progress as a whole-number share of the course completed plus a count of lessons done versus
      total.
    - Given the course's content changes (lessons added or removed), When my progress is next
      computed, Then it reflects the current set of countable lessons rather than a stale total, and
      never exceeds 100.

- **P3:** As an integrating capability, I want a trustworthy completion signal, so that certificate
  issuance and prerequisite gating can rely on it without re-deriving it.
  - Acceptance (Given/When/Then):
    - Given a learner has completed all countable lessons of a course, When completion is queried for
      that learner, Then the computed share reports 100 and downstream issuance may proceed.
    - Given a completion is recorded, When prerequisite gating evaluates the next lesson, Then it sees
      the real completion (not a stub).
    - Given a completion recorded while offline and later re-submitted, When it is ingested through the
      idempotent record path, Then it merges without creating duplicates or losing earlier completions.

## Functional requirements

- **FR-001:** The system MUST record, for an enrolled learner, the completion of an individual lesson
  together with the moment it was completed.
- **FR-002:** The system MUST treat repeated recordings of the same learner completing the same lesson
  as a single completion, never creating duplicates and never overwriting the original completion
  moment.
- **FR-003:** The system MUST refuse to record a lesson completion for a learner who is not enrolled in
  the course that contains the lesson.
- **FR-004:** The system MUST only record completion of a lesson that is a published, non-deleted
  lesson of the course; completion of an unpublished or foreign lesson MUST be refused. *(Per-content-type
  completion conditions — e.g. a video watch-threshold — are out of scope for this release; "marked
  complete by the learner" is the completion condition. (inferred))*
- **FR-005:** The system MUST compute a learner's progress through a course as the share of that
  course's countable lessons the learner has completed, expressed as a whole-number percentage from
  0 to 100, returning 0 when the course has no countable lessons.
- **FR-006:** The system MUST treat a course's countable lessons as its published, non-deleted lessons,
  excluding unpublished and deleted lessons.
- **FR-007:** The system MUST expose, alongside the percentage, the count of completed lessons, the
  total countable lessons, and the set of completed lesson identifiers, so the standing is fully
  self-describing.
- **FR-008:** The system MUST recompute progress on every read so it reflects the current countable
  set whenever course content changes, never reporting a stale total or a percentage above 100.
- **FR-009:** The system MUST never reduce a learner's recorded completions when the course's lesson
  set changes; recorded completions persist, and the reported percentage stays accurate against the
  current total.
- **FR-010:** The system MUST scope every completion record to exactly one organization and never
  expose or combine completions across organizations.
- **FR-011:** The system MUST make a learner's own progress visible to that learner; a learner's
  completions recorded under one organization MUST NOT appear under another organization.
- **FR-012:** The system MUST expose, for use by other capabilities, a completion signal (the computed
  course progress for an explicit learner) so that downstream issuance (certificates) and prerequisite
  gating rely on it without re-deriving completion.
- **FR-013:** The system MUST accept a completion captured while offline and merge it idempotently via
  the same record path, so re-submitting the same captured completion has no additional effect.

*(Deferred relative to the source prompt, recorded here as not-in-this-release: a persisted
course-progress / completed-status record with a course-completed moment (FR-007 of the prompt);
configurable completion criteria; a dedicated resume-point endpoint; a dedicated cross-course progress
overview endpoint; a dedicated offline-batch ingestion endpoint; a `CourseCompleted` event. Progress
is computed on read; the `LessonCompleted` event is emitted on first record. (inferred))*

## Key entities (plain-language business concepts)

- **Lesson completion:** a record that a specific learner completed a specific lesson at a specific
  moment, tied to one organization and one course; exists at most once per learner-and-lesson.
- **Course progress:** a learner's computed standing in a course — the whole-number share completed,
  the count of completed versus countable lessons, and the completed-lesson identifiers; derived on
  read, not stored.
- **Countable lesson set:** the published, non-deleted lessons of a course that count toward progress
  at a given time.
- **Completion signal:** the computed course progress for an explicit learner, consumed by certificate
  issuance and lesson-prerequisite gating as the single source of truth.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A learner who completes a lesson sees their course progress updated within 3 seconds in
  at least 95% of cases (the record action returns the recomputed standing).
- **SC-002:** Re-recording the same lesson completion any number of times results in exactly 1 stored
  completion and 0 changes to the original completion moment.
- **SC-003:** 0 lesson completions are ever recorded for a learner who is not enrolled in the course.
- **SC-004:** 100% of computed course-progress values fall between 0 and 100 inclusive and never exceed
  100, even immediately after lessons are added or removed.
- **SC-005:** 0 instances of a learner's progress being visible across organization boundaries.
- **SC-006:** Submitting an already-recorded completion (e.g. from offline replay) results in 0
  duplicate completions and 0 lost prior completions.
- **SC-007:** When a course's countable lessons are all completed, the completion signal reports 100 in
  100% of cases, so downstream certificate issuance gates correctly.

## Assumptions

- Assumes feature 015 (enrollments & access) is delivered (provides the enrollment check that gates
  whether a completion may be recorded).
- Assumes feature 012 (lessons & content) is delivered (provides published lessons and the published
  count from which the countable set is derived); this feature fills 012's completion port so
  prerequisite gating uses real completions.
- Assumes features 006 (tenancy) and 008 (auth) are delivered (provide organization scope and the
  learner identity).
- Assumes feature 032 (mobile & offline) supplies offline-captured completions through this idempotent
  record path; no separate offline-batch endpoint is built here.
- The completion signal produced here is the authoritative input to certificate issuance (feature 020),
  which gates on the computed percentage reaching 100; 020 does not re-derive completion.
- Completion condition is "learner marks complete"; per-content-type rules and video watch-thresholds
  are not implemented in this release. (inferred)

**Implements** PRG; **satisfies** Articles II, III.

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
