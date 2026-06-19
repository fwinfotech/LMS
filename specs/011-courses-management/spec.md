# Feature Specification: Courses Management

**Feature ID:** `011-courses-management`
**Status:** Implemented
**Inputs:** `speckit-prompts/011-courses-management/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Instructors author courses and move each one through a draft-to-published lifecycle so learners can
discover and enroll in well-formed offerings; a course is protected from being published while it is
still missing the content required to be useful, and publishing makes the course publicly announced
inside its organization.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want to create a course with a title, a unique human-readable
  address, a description, and basic metadata, and save it as a draft, so that I can begin authoring
  before it is visible to learners.
  - Acceptance (Given/When/Then):
    - Given I am an authorized instructor in my organization, When I submit a new course with a title
      and a description, Then a draft course is created, owned by me, scoped to my organization, with
      a unique human-readable address derived from the title.
    - Given a course title that would produce an address already used by another course in my
      organization, When I create the course, Then the system produces a distinct address and never
      reuses an existing one.
    - Given I am not an authorized instructor, When I attempt to create a course, Then the action is
      refused.

- **P2:** As an instructor, I want to define and edit a course's curriculum structure (its ordered
  sections) and metadata while it is a draft, so that I can shape the course before publishing.
  - Acceptance (Given/When/Then):
    - Given a draft course I own, When I add, rename, reorder, or remove curriculum sections, Then the
      course reflects the new structure and ordering.
    - Given a course I do not own, When I attempt to edit it, Then the action is refused.
    - Given a published course, When I edit core descriptive fields (title/description/metadata), Then
      the changes are saved and the course remains published. *(inferred: curriculum structure and the
      address can only change while the course is a draft.)*

- **P3:** As an instructor, I want to publish a course once it meets the required-content rule and
  unpublish it later, so that learners only ever see complete, intentionally-released courses.
  - Acceptance (Given/When/Then):
    - Given a draft course I own that satisfies the required-content rule, When I publish it, Then its
      lifecycle state becomes published and an announcement of the publication is raised exactly once
      for downstream consumers.
    - Given a draft course I own that does NOT satisfy the required-content rule, When I attempt to
      publish it, Then publication is refused and I am told which requirements are unmet.
    - Given a published course I own, When I unpublish it, Then it returns to a non-public (draft)
      state and learners can no longer discover it.

## Functional requirements

- **FR-001:** The system MUST let an authorized instructor create a course with at minimum a title and
  a description, recording the creating instructor as the owner and the course's owning organization.
- **FR-002:** The system MUST assign every course a human-readable address that is unique within its
  organization and stable enough to be used for navigation and sharing.
- **FR-003:** The system MUST allow the owner to edit a course's title, description, and metadata, and
  MUST recompute or preserve the human-readable address according to the address policy.
- **FR-004:** The system MUST allow the owner to define an ordered curriculum structure for a course
  (sections) and to add, rename, reorder, and remove those parts while the course is a draft.
- **FR-005:** The system MUST maintain an explicit lifecycle for each course consisting of at least a
  draft state and a published state, with controlled transitions between them.
- **FR-006:** The system MUST refuse to publish a course unless it satisfies the required-content rule,
  and MUST report which requirements are unmet when it refuses. *(inferred: the shipped base rule is a
  non-empty title, a non-empty description, and at least one curriculum section; content features
  contribute extra rules at publish time — see Assumptions.)*
- **FR-007:** The system MUST raise an announcement that a course has been published, so other parts of
  the platform (catalog/search, notifications) can react without the course feature contacting them
  directly.
- **FR-008:** The system MUST allow the owner to unpublish a previously published course, after which
  the course is no longer discoverable by learners.
- **FR-009:** The system MUST ensure every course belongs to exactly one organization and MUST never
  expose or allow modification of a course across organizations.
- **FR-010:** The system MUST restrict authoring and lifecycle actions on a course to the owning
  instructor (and organization administrators), so an instructor cannot manage courses they do not own.
- **FR-011:** The system MUST allow listing and viewing of an instructor's own courses with their
  current lifecycle state, and MUST allow viewing of a single course's details.
- **FR-012:** The system MUST record sensitive lifecycle actions (create, publish, unpublish) so they
  can later be reviewed.
- **FR-013:** The system MUST treat repeated identical publish requests for the same course safely, so
  a course is not announced more than once for a single publication, even under concurrent requests.

## Key entities (plain-language business concepts)

- **Course:** an authored offering owned by one instructor and belonging to exactly one organization;
  has a title, a unique human-readable address, a description, free-form metadata, a lifecycle state
  (draft/published), a publication time, and an ordered curriculum structure.
- **Curriculum section:** an ordered part of a course's structure that groups content; belongs to one
  course and has a position relative to its siblings. *(Lessons/content blocks inside a section are
  owned by feature 012.)*
- **Course owner:** the instructor responsible for a course; the party authorized to author and change
  its lifecycle (with organization-administrator override).
- **Publication announcement:** the business notification that a course has transitioned to published,
  consumed by other capabilities (discovery, notifications) rather than produced for direct use.
- **Course lifecycle state:** the controlled status of a course (draft or published) governing
  visibility and permitted actions.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An instructor can create a draft course and reach an editable curriculum view in 3 steps
  or fewer.
- **SC-002:** 100% of attempts to publish a course that does not meet the required-content rule are
  refused, with the unmet requirements named.
- **SC-003:** 0 courses are ever visible to, editable by, or attributable to an organization other than
  the one that owns them.
- **SC-004:** A single publication of a course results in exactly 1 publication announcement, even if
  the publish action is requested up to 5 times in quick succession.
- **SC-005:** 95% of course create, edit, and publish actions complete and confirm to the instructor
  within 2 seconds under normal load.
- **SC-006:** 100% of attempts by a non-owning, non-admin user to author or change the lifecycle of a
  course are refused.
- **SC-007:** Every human-readable course address is unique within its organization across at least
  10,000 courses with 0 collisions.

## Assumptions

- Assumes feature 006 (tenancy & organizations) is delivered (provides the organization a course is
  scoped to and the tenant context).
- Assumes feature 008 (auth, identity & authorization) is delivered (provides the instructor role,
  ownership/resource-scoped permission checks, and admin override).
- Assumes feature 003 (jobs & events foundation) is delivered (provides the reliable announcement
  mechanism — the transactional outbox — used to broadcast publication).
- The detailed lessons/content blocks inside curriculum sections are owned by feature 012 (lessons &
  content); this feature owns the course shell, its lifecycle, and its curriculum-section ordering, and
  references content sufficiency only as the publish required-content rule.
- Required-content rule (shipped): a course must have a non-empty title, a non-empty description, and
  at least one curriculum section before it may be published. Content features extend this without this
  feature depending on them — feature 012 adds "each section needs a published lesson" via a publish
  registry, and all unmet reasons (base + extra) are reported together. *(inferred from implementation.)*
- Human-readable address (shipped): generated once from the title at creation (with a numeric suffix on
  collision), may be changed by the owner while the course is a draft, and must stay unique within the
  organization. *(inferred resolution of FR-002 clarification.)*
- Co-instructor / multi-author support is **not** built; a course has exactly one owner, with
  organization-administrator (and super-admin) override. *(inferred resolution of the FR-013
  clarification.)*
- Idempotency of publish is achieved by aggregate state plus an optimistic-concurrency version (a lost
  race is refused so exactly one announcement is emitted), rather than an `Idempotency-Key` header on
  the publish request. *(inferred from implementation.)*

**Implements** CRS; **satisfies** Articles II, XII, XIV (and IV, V, X).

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
