# Feature Specification: Lessons & Content

**Feature ID:** `012-lessons-content`
**Status:** Implemented
**Inputs:** `speckit-prompts/012-lessons-content/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Instructors structure a course's curriculum into ordered modules (sections) and lessons, compose each
lesson from a sequence of content blocks (text, video, file, embedded resource), control order and
release sequencing, and publish lessons — so a published course delivers a coherent, well-paced
learning path and learners only ever see complete, released, unlocked content.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want to add lessons within a course's modules and arrange them in a
  deliberate order, so that learners progress through the material in the sequence I intend.
  - Acceptance (Given/When/Then):
    - Given a course I own in draft, When I add a lesson inside one of its modules, Then the lesson
      appears in the curriculum with a defined position.
    - Given a module with several lessons, When I move a lesson to a new position, Then the curriculum
      reflects the new order immediately and the positions of the other lessons adjust consistently with
      no gaps or duplicates.
    - Given a course I do not own, When I attempt to add or reorder its lessons, Then the action is refused.

- **P2:** As an instructor, I want to build a lesson out of ordered content blocks of different kinds
  (text, video, file, embedded resource), so that I can present rich material in the order learners
  should consume it.
  - Acceptance (Given/When/Then):
    - Given a lesson in draft, When I set a text block, a video block referencing an uploaded asset, and
      a file block, Then the lesson shows those blocks in the order I placed them.
    - Given a lesson with content blocks, When I reorder or remove a block, Then the lesson's block
      sequence updates and remains contiguous.
    - Given a content block that references a stored asset which is not yet available for delivery, When
      I attempt to publish the lesson, Then publishing is refused with a clear reason naming the
      unavailable asset.

- **P3:** As an instructor, I want to publish a lesson (and optionally set when its material becomes
  available, or gate it behind prerequisites), so that learners only see complete, released content.
  - Acceptance (Given/When/Then):
    - Given a draft lesson that has at least one content block and no unresolved references, When I
      publish it, Then it becomes visible to enrolled learners and its state shows as published.
    - Given a lesson with no content blocks, When I attempt to publish it, Then publishing is refused
      with a clear reason.
    - Given a lesson configured to release at a future moment, When a learner views the course before
      that moment, Then the lesson is listed as not-yet-available and its content is withheld; after
      that moment it becomes available.
    - Given a learner who has not completed a prerequisite lesson in a sequenced module, When they open
      the dependent lesson, Then access is withheld until the prerequisite is completed.

## Functional requirements

- **FR-001:** The system MUST let an authorized instructor create lessons within a module of a course
  they own, each lesson having a title and a position within its module.
- **FR-002:** The system MUST let an authorized instructor edit and remove lessons, each lesson having a
  title, an optional estimated duration, a position within its module, and a publication state.
- **FR-003:** The system MUST keep lessons in an explicit, gap-free, duplicate-free order within a module
  and MUST let an instructor reorder them, updating affected positions consistently in one operation.
- **FR-004:** The system MUST allow a lesson to be composed of an ordered sequence of content blocks,
  where each block is one of: formatted text, a video reference, a downloadable file reference, or an
  embedded external resource.
- **FR-005:** The system MUST let an instructor set the full ordered set of content blocks of a lesson
  while keeping the block sequence contiguous (add/edit/reorder/remove via a whole-set replace).
- **FR-006:** The system MUST allow video and file content blocks to reference assets that were uploaded
  and stored elsewhere, and MUST NOT accept or relay the asset bytes through the lesson-authoring flow.
- **FR-007:** The system MUST refuse to publish a lesson that has no content blocks.
- **FR-008:** The system MUST refuse to publish a lesson whose content blocks reference an asset that is
  not yet available for delivery, and MUST state which asset is unavailable.
- **FR-009:** The system MUST let an instructor publish and unpublish individual lessons, recording the
  resulting state; publish and unpublish are idempotent.
- **FR-010:** The system MUST withhold unpublished lessons and their content from learners while keeping
  them editable by the owning instructor.
- **FR-011:** The system MUST support optional scheduled release of a lesson, withholding its content
  from learners until the configured release moment and making it available thereafter; release moments
  MUST be interpreted unambiguously with respect to time zone (stored as a UTC instant).
- **FR-012:** The system MUST support optional sequencing rules within a course so that a lesson can be
  gated behind one or more prerequisite lessons, withholding access until the prerequisites are
  satisfied. Prerequisite "satisfied" means formally completed via the progress capability (016);
  prerequisites MUST be lessons of the same course and MUST NOT form a cycle.
- **FR-013:** The system MUST restrict all lesson and content-block management to the instructor who owns
  the parent course (or an authorized administrator), refusing the action otherwise.
- **FR-014:** The system MUST scope every lesson and content block to exactly one organization and MUST
  NOT expose them across organizations.
- **FR-015:** The system MUST present a learner with only the lessons that are published, released, and
  unlocked for them, in the instructor-defined order; withheld lessons MUST carry no content and a
  machine-readable reason (not-released / locked).
- **FR-016:** The system MUST preserve the integrity of the curriculum when a module containing lessons
  is removed by cascade-deleting that module's lessons; a prerequisite pointing at a since-deleted lesson
  MUST NOT permanently lock the dependent lesson.

## Key entities (plain-language business concepts)

- **Module (Section):** a named, ordered grouping of lessons within a single course; provided by feature
  011 (`CurriculumSection`); each lesson belongs to exactly one module. (inferred: "module" in the prompt
  maps to feature 011's `CurriculumSection`.)
- **Lesson:** a unit of study within a module; has a title, an optional estimated duration, a position, a
  publication state, an optional scheduled-release moment, an ordered set of content blocks, and an
  optional list of prerequisite lessons. Belongs to one course and one organization.
- **Content block:** an ordered piece of a lesson's material; has a kind (text, video, file, embed), a
  position, and either inline content (text body / embed URL) or a reference to a stored asset
  (video/file asset key). Asset bytes never travel through this flow.
- **Estimated duration:** an instructor-provided non-negative integer count of minutes, used for pacing
  and display.
- **Curriculum:** the ordered tree of modules and lessons that defines the learning path of a course;
  exposed in an instructor view (everything) and a learner view (published + released + unlocked only).

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An instructor can add a new lesson with at least one content block to an existing module in
  5 steps or fewer.
- **SC-002:** After an instructor reorders lessons or content blocks, the new order is reflected to that
  instructor in under 2 seconds in at least 95% of cases.
- **SC-003:** 100% of attempts to publish a lesson that has no content blocks, or that references an
  unavailable asset, are refused with a reason that names the problem.
- **SC-004:** 0 lessons that are unpublished, not-yet-released, or locked behind an unmet prerequisite
  are ever shown with their content to a learner.
- **SC-005:** 0 instances of a lesson or content block being visible or editable across organization
  boundaries, or by a non-owner instructor.
- **SC-006:** A learner opening a published course sees its modules and available lessons in the exact
  instructor-defined order in 100% of cases.
- **SC-007:** A course with up to 30 modules and 300 lessons can be loaded for authoring and its full
  curriculum reordered without error.

## Assumptions

- Assumes feature 011 (courses management) is delivered (provides the owning Course, its draft→published
  lifecycle, the ordered `CurriculumSection` that acts as the "module", and resource-scoped instructor
  ownership). This feature extends 011's publish rule via a content registry: a course requires at least
  one published lesson per section to publish. (inferred from implementation.)
- Assumes feature 013 (files & media) provides the asset availability signal that video/file blocks
  reference; until 013 is present the availability port defaults to "available". (inferred default.)
- Assumes feature 016 (progress tracking) provides lesson-completion data for prerequisite gating; until
  016 is present the completion port returns none, so any prerequisite locks the dependent lesson.
  (inferred default.)
- Assumes feature 006 (tenancy) provides the organization scope and feature 008 (auth) provides the
  instructor/administrator identity and ownership checks.
- The four content-block kinds in scope are text, video, file, and embed; richer standards-based content
  (SCORM/xAPI/LTI) is out of scope and deferred.
- Scheduled release and prerequisite sequencing are optional per-lesson settings; a lesson with neither
  behaves as immediately available once published.

**Implements** LSN; **satisfies** Articles II, XII.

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
