# Feature Specification: Gamification

**Feature ID:** `024-gamification`
**Status:** Implemented
**Inputs:** `speckit-prompts/024-gamification/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Recognize and motivate learners by automatically awarding points and badges when they reach learning
milestones (lesson completed, course completed, certificate earned), and let them see how their
activity compares within their own organization through a ranked leaderboard — with every reward
decided by deterministic, fair, idempotent rules so identical histories always yield identical
recognition.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want to earn points and badges automatically when I reach learning
  milestones, so that my progress is recognized without me having to claim anything.
  - Acceptance (Given/When/Then):
    - Given a milestone I have just reached (e.g. I completed a lesson, completed a course, or earned a
      certificate), When the milestone is recorded, Then the matching points are added to my total and
      any associated badge appears in my collection.
    - Given I have already been recognized for a particular milestone, When the same milestone is
      processed again, Then I am not awarded points or that badge a second time and my totals are
      unchanged.
    - Given the same underlying milestone is recorded more than once, When recognition is evaluated,
      Then each eligible award is granted at most once (no duplicates).

- **P2:** As a learner, I want to see my own recognition summary, so that I know how much I have
  accumulated and which badges I hold.
  - Acceptance (Given/When/Then):
    - Given I have earned recognition, When I view my summary, Then I see my total points, the distinct
      badges I hold, and how many awards I have received, scoped only to my own organization.
    - Given I belong to one organization, When I view my summary, Then I never see recognition computed
      under another organization, even for the same identity. (inferred — verified by the
      cross-organization invariant test)

- **P3:** As a learner, I want to see optional standings within my organization, so that I can see how
  my activity compares with my peers.
  - Acceptance (Given/When/Then):
    - Given standings are viewed, When I open the leaderboard, Then I see a ranked list scoped to my
      organization, ordered by total points, with each participant's rank and score.
    - Given participants from other organizations exist, When I view the leaderboard, Then none of them
      appear — only my own organization's participants are ranked.

## Functional requirements

- **FR-001:** The system MUST recognize learning milestones — at minimum a lesson being completed, a
  course being completed, and a certificate being earned — and translate each into a defined points
  value and, optionally, a badge.
- **FR-002:** The system MUST award points (and any associated badge) to a learner automatically when a
  milestone is recorded, without the learner needing to claim it.
- **FR-003:** The system MUST recognize each distinct milestone for a given learner at most once, so
  that re-processing the same or repeated milestone never produces duplicate points or a duplicate
  award.
- **FR-004:** The system MUST record, for every award, the learner, the milestone kind and identity
  that triggered it, the points value, any badge, and the moment it was earned.
- **FR-005:** The system MUST present a learner their own recognition summary — total points, the
  distinct badges held, and the count of awards earned.
- **FR-006:** The system MUST apply the same point value for the same kind of milestone every time, so
  that awarding is fully deterministic (lesson_completed = 10, course_completed = 50,
  certificate_issued = 100). (inferred values — confirmed in implementation; not specified in the
  source prompt)
- **FR-007:** The system MUST decide every award outcome by deterministic rules, so that two learners
  with identical qualifying histories always receive identical recognition and the same inputs always
  produce the same result.
- **FR-008:** The system MUST ensure each learner's recognition belongs to exactly one organization,
  and MUST never let a learner see or be ranked against another organization's data.
- **FR-009:** The system MUST support a standings view scoped to a single organization, ranking
  participants by total points (top N).
- **FR-010:** The system MUST treat recognition as derived from underlying learning milestones supplied
  by upstream features, consuming each milestone idempotently rather than producing it.
- **FR-011:** [NEEDS CLARIFICATION] Daily learning streaks (current count, longest-ever, timezone-aware
  day boundaries, reset window) were specified (P2 in the source prompt) but are NOT in the shipped
  implementation; the shipped model awards points/badges only. Deferred.
- **FR-012:** [NEEDS CLARIFICATION] Standings opt-out and per-organization enable/disable of standings
  were specified but are NOT in the shipped implementation; the leaderboard is always available to
  authenticated org members and includes all participants. Deferred.
- **FR-013:** [NEEDS CLARIFICATION] Authorable badge-definition / achievement-rule catalog was
  specified; the shipped implementation hard-codes the milestone→points map and accepts a badge label
  on award rather than exposing a configurable catalog. Deferred.
- **FR-014:** [NEEDS CLARIFICATION] Reconciliation of revoked milestones (e.g. certificate revoked)
  is unresolved in the source prompt and is not implemented; awards are retained once recorded.
- **FR-015:** The system SHOULD evaluate and grant recognition off the main interaction path so that
  recording a milestone is never slowed by gamification work. (The award method is designed to be
  driven by an outbox subscriber in the worker; that subscriber wiring is a documented follow-up —
  inferred from the module export comment.)

## Key entities (plain-language business concepts)

- **Gamification Award:** the fact that a specific learner was recognized for a specific milestone — the
  learner, the milestone kind, the milestone identity, the points value, an optional badge label, and
  when it was earned. A learner is awarded any given milestone at most once.
- **Milestone Event:** an underlying learning achievement (lesson completed, course completed,
  certificate earned) that recognition reacts to; produced by upstream features (016, 020), never by
  this feature.
- **Recognition Summary:** a learner's accumulated total points, the distinct set of badges held, and
  the count of awards, scoped to one organization.
- **Leaderboard Entry:** a participant's rank and total points within one organization.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** When a learner reaches a milestone, the resulting points/badge appear in their summary
  within 60 seconds of the milestone being recorded.
- **SC-002:** Re-processing the same milestone at least 3 times results in exactly 1 award of points and
  0 duplicate badges.
- **SC-003:** For 2 learners with identical qualifying histories, the awarded points and badges match
  100% of the time (fully deterministic).
- **SC-004:** 0 cross-organization recognition accesses succeed across the full test suite, and no
  learner is ranked against a participant from another organization.
- **SC-005:** 100% of leaderboard entries shown reflect only the viewing learner's organization (0
  entries from outside the organization).
- **SC-006:** Computing recognition adds no more than 50 milliseconds to the action that recorded the
  underlying milestone (work happens off the main interaction path).

## Assumptions

- Assumes feature 016 (progress tracking) is delivered (provides lesson-completed and course-completed
  milestones).
- Assumes feature 020 (certificates) is delivered (provides the certificate-earned milestone).
- Assumes feature 003 (jobs & events foundation) is delivered (provides the outbox + off-request-path
  background processing through which milestone events are intended to drive awarding).
- Assumes feature 006 (tenancy & organizations) is delivered (provides the single organization every
  award is isolated to).
- Assumes feature 008 (auth) is delivered (provides the authenticated principal — account + tenant +
  role — used to scope summary and leaderboard reads).
- Assumes feature 021 (notifications) owns informing a learner that a badge was earned.
- Default recognition is additive and deterministic. Streaks, standings opt-out/per-org enablement, an
  authorable badge catalog, and revoked-milestone reconciliation were specified but DEFERRED in this
  slice (tracked as [NEEDS CLARIFICATION] above).

**Implements** GAM; **satisfies** Articles II, IV, V, X, XIV.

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
