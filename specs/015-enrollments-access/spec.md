# Feature Specification: Enrollments & Access

**Feature ID:** `015-enrollments-access`
**Status:** Implemented
**Inputs:** `speckit-prompts/015-enrollments-access/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

A learner gains access to a course's content by being enrolled in it — either by enrolling themselves
or by being enrolled by an authorized administrator or instructor — so that the right people, and only
the right people, reach the right courses. Every enrollment belongs to exactly one organization,
eligibility is confirmed at the moment of enrollment, asking to enroll more than once never creates
duplicate access, and this feature is the authority other capabilities consult to gate course content.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want to enroll myself in an available course in my organization and
  immediately gain access to its content, so that I can start learning without waiting for an
  administrator.
  - Acceptance (Given/When/Then):
    - Given I am an authorized learner and a published course in my organization that I am eligible for,
      When I request to enroll, Then an active enrollment is created linking me to that course within my
      organization and I gain access to the course's content.
    - Given I am already actively enrolled in that course, When I request to enroll again, Then no second
      enrollment is created and my existing access is unchanged.
    - Given a course that is not eligible for me (not published, in another organization, or denied by an
      access-entitlement rule), When I request to enroll, Then enrollment is refused and I am told why.

- **P2:** As an organization administrator or the owning instructor, I want to enroll a learner into a
  course, so that I can place assigned learners into the right courses without each learner self-serving.
  - Acceptance (Given/When/Then):
    - Given I am an authorized administrator or owning instructor and an eligible learner in my
      organization, When I enroll that learner into a course in my organization, Then an active
      enrollment is created for that learner and they gain access to the course's content.
    - Given a learner who is not in my organization, When I attempt to enroll them, Then the action is
      refused and no cross-organization enrollment is ever created.
    - Given the same enrollment request is delivered more than once, When the requests are processed,
      Then the learner ends up with exactly one enrollment and is never enrolled twice.

- **P3:** As an administrator/instructor (or the learner themselves), I want to unenroll (withdraw) from
  a course and review the courses a learner is enrolled in, so that access can be corrected over the
  course's life.
  - Acceptance (Given/When/Then):
    - Given a learner with an active enrollment in a course in my organization, When I withdraw them,
      Then their enrollment becomes inactive and they immediately lose access to the course's content.
    - Given an inactive (previously withdrawn) learner, When enrollment is requested again, Then a valid
      active enrollment is re-established according to the eligibility rules.
    - Given my own enrollments, When I list them, Then I see only my active enrollments, each with its
      course, status, and the time it was created.

## Functional requirements

- **FR-001:** The system MUST allow an authorized learner to enroll themselves in a course that is
  available to them within their own organization, and on success MUST grant that learner access to the
  course's content.
- **FR-002:** The system MUST allow an authorized administrator or the owning instructor to enroll an
  eligible learner of their organization into a course of the same organization. (inferred: enrollment is
  one learner per request in the current build; multi-learner batch enroll is deferred — see Assumptions.)
- **FR-003:** The system MUST ensure every enrollment belongs to exactly one organization and links a
  learner and a course that both belong to that same organization; the system MUST never create, read, or
  modify an enrollment across organizations.
- **FR-004:** The system MUST confirm a learner's eligibility for a course at the moment of enrollment —
  the course must exist and be published in the learner's organization — and MUST refuse enrollment when
  a rule is not met, telling the requester the reason.
- **FR-005:** The system MUST treat repeated identical enrollment requests for the same learner-and-course
  as safe, producing at most one active enrollment regardless of how many times the request is received.
- **FR-006:** The system MUST consult the platform's access-entitlement decision before completing an
  enrollment and MUST honor a denial, while treating "no applicable restriction" as permitted by default
  so that enrollment works before any paid-access rules exist. Resolved: a default-allow entitlement port
  introduced by 008 is consulted; feature 029 (billing) fills it so paid courses can deny.
- **FR-007:** The system MUST allow an authorized administrator, owning instructor, or the learner
  themselves to withdraw (unenroll), after which that learner immediately loses access to the course's
  content while the historical record that they were once enrolled is preserved (status becomes inactive,
  not deleted).
- **FR-008:** The system MUST be the authority that determines whether a given person may access a given
  course's content, exposed as a reusable access decision other features rely on to gate course content.
- **FR-009:** The system MUST allow listing the courses a learner is enrolled in, scoped to the viewer's
  organization, showing each enrollment's course, status, and the time it was created. (inferred: the
  current build ships the learner's own list (`/me/enrollments`); a course-roster list endpoint for
  admins is deferred — see Assumptions.)
- **FR-010:** The system MUST raise a business notification when a learner becomes enrolled, so other
  capabilities (notifications, calendar, progress) can react without this feature contacting them
  directly, and MUST raise it exactly once per new enrollment. Resolved: `LearnerEnrolled` is emitted via
  the transactional outbox; a `LearnerWithdrawn` event is emitted on withdrawal.
- **FR-011:** The system MUST restrict who may enroll/withdraw others to authorized administrators and the
  owning instructor; a learner MUST only be able to enroll or withdraw themselves.
- **FR-012:** The system MUST record sensitive enrollment actions (enrolling and withdrawing) as a
  reviewable, tamper-evident administrative event attributable to the acting principal.
- **FR-013:** The system MUST support self-enrollment and administrator/instructor enrollment as the ways
  an enrollment begins. (inferred: invitation-based enrollment and an `origin` attribute are not modeled
  in the current build — deferred per the source-prompt open question.)
- **FR-014:** The system SHOULD enforce any per-course capacity limit at enrollment time. (inferred:
  capacity is not configured or enforced in the current build — deferred per the source-prompt open
  question.)
- **FR-015:** The system SHOULD define enrollment transfer between courses. (inferred: transfer is treated
  as withdraw-then-re-enroll in the current build; no dedicated transfer operation — deferred per the
  source-prompt open question.)

## Key entities (plain-language business concepts)

- **Enrollment:** the relationship granting one learner access to one course; belongs to exactly one
  organization; has a status (`active` or `withdrawn`), the time it was created, and the time it ended if
  withdrawn. At most one enrollment row per `(organization, course, learner)`.
- **Learner:** the person granted course access through an enrollment; belongs to one organization and may
  hold many enrollments.
- **Course (referenced):** the offering whose content an enrollment grants access to; must belong to the
  same organization as the enrollment and be published to be enrollable (read via a course-lookup port).
- **Eligibility:** the conditions checked at enrollment time — course exists + published + same
  organization, and the access-entitlement decision — that determine whether a learner may enroll.
- **Access decision:** the determination, based on a learner's active enrollment, of whether that learner
  may reach a course's content; consumed by content/progress features as a reusable check.
- **Enrollment notification:** the business event (`LearnerEnrolled` / `LearnerWithdrawn`) announcing the
  change, consumed by other capabilities rather than produced for direct use.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An eligible learner can enroll in an available course and reach its first piece of content
  in 3 steps or fewer.
- **SC-002:** 0 enrollments are ever created, listed, or modified across organizations; an enrollment, its
  learner, and its course always share exactly 1 organization (proven by the invariant gate).
- **SC-003:** A single intent to enroll a given learner in a given course results in exactly 1 active
  enrollment, even when the enroll request is received multiple times in quick succession.
- **SC-004:** 100% of enrollment attempts that fail an eligibility rule are refused with the specific
  reason named (course-not-enrollable, entitlement-denied, or not-authorized).
- **SC-005:** A learner who is withdrawn loses access to the course's content within 5 seconds of the
  withdrawal being confirmed (access check returns false immediately on commit).
- **SC-006:** 100% of attempts to enroll or withdraw another person without the required authority are
  refused.
- **SC-007:** 95% of enrollment actions complete and confirm to the requester within 2 seconds under
  normal load (target p95 < 500ms incl. outbox write).
- **SC-008:** Each new enrollment produces exactly 1 enrollment notification for downstream consumers,
  with 0 duplicates.

## Assumptions

- Assumes feature 006 (tenancy & organizations) is delivered (the organization an enrollment is scoped to
  and the explicit tenant context).
- Assumes feature 008 (auth, identity & authorization) is delivered (learner/instructor/administrator
  roles, resource-scoped permission checks via `PolicyService.canManageMembers`, and the default-allow
  access-entitlement port this feature consults; feature 029 fills the port for paid access).
- Assumes feature 011 (courses management) is delivered (the published course an enrollment targets and
  the course→organization relationship, read via a course-lookup port).
- Assumes feature 003 (jobs & events foundation) is delivered (the transactional outbox used to announce a
  new enrollment exactly once).
- Open questions from the source prompt are resolved by deferral without blocking the MVP: the first
  release supports self-enrollment and admin/instructor enrollment; invitation-based enrollment +
  `origin` attribute (FR-013), per-course capacity/waitlist (FR-014), and course-to-course transfer
  (FR-015) are deferred; multi-learner batch enroll and an admin course-roster list endpoint (parts of
  FR-002/FR-009) are deferred; a dedicated learner-facing web enroll UI is delivered by feature 030.

**Implements** ENR; **satisfies** Articles II, IV, X (also III, V, XII, XIV, XI, XVII).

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
