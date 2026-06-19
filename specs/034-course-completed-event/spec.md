# Feature Specification: Course Completion Event (Single Source of Truth)

**Feature ID:** `034-course-completed-event`
**Status:** Draft
**Inputs:** `speckit-prompts/034-course-completed-event/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Establish one authoritative "this learner has completed this course" fact and event. The first time a
learner's progress reaches 100% of a course's countable lessons, the system records a durable
completion (with the moment it happened) and emits a single **course-completed** event — so that
certificate issuance, prerequisite/path gating, gamification, and notifications all react to one source
of truth instead of each re-deriving completion on its own and drifting apart.

> **Context (why this slice exists):** feature 016 computes progress on read and emits only a
> per-lesson `LessonCompleted` event; it deliberately did **not** persist a course-completed moment or
> emit a `CourseCompleted` event. Meanwhile certificates (020), lesson/path prerequisites (012), and
> gamification (024) each consume "completion" independently, and behavior when lessons are added or
> removed after 100% is unspecified — risking inconsistent certificate/badge/gating outcomes. This
> slice closes that gap with a single completion event and a stable completion fact.

## Clarifications

### Session 2026-06-20

- Q: Once a learner completes a course, if lessons are later added, should completion ever reset or
  re-fire? → A: **One-time latch.** Completion is permanent per learner+course; later content changes
  never un-complete the learner nor re-emit the course-completed event; any issued certificate stays
  valid; the on-read progress percentage may display below 100 to reflect newly outstanding lessons. No
  re-completion cycle this release.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP — integrating capability):** As a downstream capability (certificates, badges, path
  gating), I want a single course-completed event emitted exactly once when a learner first finishes a
  course, so that I can act on completion without re-deriving it and without firing twice.
  - Acceptance (Given/When/Then):
    - **Given** a learner has completed all but one countable lesson, **When** the final countable
      lesson is recorded and the learner's progress first reaches 100%, **Then** a single
      course-completed event is emitted for that learner and course, carrying the completion moment.
    - **Given** the learner is already complete, **When** further completions are recorded or progress
      is re-read, **Then** no additional course-completed event is emitted.
    - **Given** the event is redelivered or its processing is retried, **When** a consumer handles it,
      **Then** the consumer sees it as the same single completion (no duplicate certificate/badge).

- **P2:** As the platform, I want completion to be durable against later content changes, so that adding
  or removing lessons after a learner has completed does not corrupt their completion or re-trigger
  downstream effects.
  - Acceptance (Given/When/Then):
    - **Given** a learner has completed a course, **When** a new countable lesson is later added,
      **Then** the recorded completion and its moment persist, any issued certificate remains valid,
      and the course-completed event is **not** re-emitted; the learner's displayed percentage may fall
      below 100 to reflect the new outstanding lesson.
    - **Given** a learner has completed a course, **When** countable lessons are later removed, **Then**
      the recorded completion persists and is not re-emitted.

- **P3:** As a learner, I want to see that I completed a course and when, so that my standing is clear
  and stable.
  - Acceptance (Given/When/Then):
    - **Given** I have completed a course, **When** I view it, **Then** I see a completed status and the
      moment I first completed it, and that moment does not change on subsequent reads.

## Functional requirements

- **FR-001:** The system MUST emit exactly one course-completed event for a given learner and course the
  first time that learner's completion signal reaches 100% of the course's countable lessons, carrying
  the learner, course, organization, and the completion moment.
- **FR-002:** The system MUST persist the completion fact (that the learner completed the course, and
  the moment of first completion) as a durable record, so the fact is not recomputed away when course
  content later changes.
- **FR-003:** The system MUST emit the event through the transactional outbox so downstream consumers
  receive it reliably and off the request path, with each consumer concern owned by a single subscriber.
- **FR-004:** The system MUST be idempotent and exactly-once-effective: repeated lesson-completion
  recordings, re-reads of progress, or event redelivery MUST NOT produce a second course-completed
  event or a second completion record for the same learner and course.
- **FR-005:** The system MUST keep a recorded completion stable when the course's countable lesson set
  changes after completion — the completion fact and moment persist, the event is not re-emitted, and
  any downstream artifact already issued (e.g. a certificate) remains valid. The on-read progress
  percentage MAY drop below 100 to reflect newly outstanding lessons. **Confirmed policy: course
  completion is a permanent one-time latch per learner and course; there is no re-completion cycle after
  new content in this release** (see Clarifications).
- **FR-006:** The system MUST expose the completion fact (status + first-completion moment) for a
  learner and course so that certificate issuance (020), prerequisite/path gating (012), gamification
  (024), and notifications (021/033) consume it rather than independently re-deriving completion.
- **FR-007:** The system MUST scope every completion fact and event to exactly one organization, and
  never expose or combine completion across organizations.
- **FR-008:** The system MUST preserve feature 016's existing behavior — completions are still recorded
  per lesson and progress is still computed on read — and add the course-completed latch and event on
  top without changing how individual lesson completions are recorded.

## Key entities (plain-language business concepts)

- **Course completion (fact):** a durable record that a specific learner first completed a specific
  course at a specific moment, tied to one organization; exists at most once per learner and course.
- **Course-completed event:** the single domain event emitted when the completion fact is first
  established, consumed by certificates, gamification, path gating, and notifications.
- **Completion signal (existing):** the on-read computed course progress from feature 016; reaching
  100% is the trigger that establishes the completion fact, after which the fact — not the live
  percentage — is the authoritative "completed" answer.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** Exactly one course-completed event is emitted per learner and course across the full test
  suite; 0 duplicate emissions occur under repeated completions, re-reads, or event redelivery.
- **SC-002:** When a learner first reaches 100% of a course's countable lessons, certificate issuance is
  driven by the completion event in 100% of cases (issuance no longer re-derives completion).
- **SC-003:** Adding or removing countable lessons after a learner has completed causes 0 retroactive
  un-completions, 0 re-emissions of the event, and 0 invalidations of an already-issued certificate.
- **SC-004:** A learner's recorded first-completion moment is identical across repeated reads 100% of
  the time.
- **SC-005:** 0 completion facts or events cross organization boundaries across the full test suite.

## Assumptions

- Assumes feature 016 (progress tracking) is delivered (provides the on-read completion signal and the
  per-lesson completion records this slice latches on top of).
- Assumes feature 003 (jobs & events foundation) is delivered (provides the transactional outbox used to
  emit the event reliably).
- Consumed by feature 020 (certificates), feature 012 (lesson/path prerequisites), feature 024
  (gamification), and features 021/033 (notifications); this slice is the single producer of the
  course-completed signal those features consume.
- This slice resolves the cross-feature "stale completion / re-counting" ambiguity recorded across
  016/020/024 by making completion a persisted, one-time latch with a single event.

**Implements** PRG (extends 016); **satisfies** Articles II, III, VII, XIV.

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
