# Feature Specification: Learning Paths & Programs

**Feature ID:** `051-learning-paths-programs`
**Status:** Draft
**Inputs:** `speckit-prompts/051-learning-paths-programs/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Let an organization compose several existing courses into an ordered, named program (a "track") —
gating later courses behind the completion of earlier ones, mapping the competencies each course
confers, tracking a learner's progress across the whole program, and awarding a single spanning
credential when the program is finished — so that learners can follow a coherent multi-course
journey toward a recognized outcome rather than a disconnected pile of separate courses.

> **Context (why this slice exists):** the platform's curriculum currently stops at the single
> course. Courses (011) carry only an in-course curriculum; lesson prerequisites (012) are strictly
> lesson-to-lesson **within one course**; progress (016) and the one-time course-completed latch
> (034) report standing **per course**; and certificates (020) are issued **per course only**. There
> is no model for an ordered set of courses, no cross-course prerequisite, no competency map across
> courses, and no credential that spans courses (confirmed: no program / path / competency concept
> exists in the built modules or data model). This slice adds the higher-order curriculum on top of
> those primitives, consuming 034's course-completed signal as the single source of truth for "course
> done" and reusing 015 for the per-course access a program implies.

## Clarifications

### Session 2026-06-20

- Q: Are per-course enrollments created up front for all member courses at program-enroll time, or lazily as each course unlocks? → A: **Lazily — a member course's per-course access is granted only when it unlocks (its prerequisites are complete), the first one(s) at program-enroll time** (fail-closed: never grants access to a still-gated course; access always flows through the per-course authority of feature 015, never bypassing it).
- Q: Does program completion require ALL member courses, or can an author require an N-of-M / optional-member rule? → A: **Configurable per program with a sensible default of "all required" — an author may mark individual member courses as optional; program completion requires every non-optional (required) member course, and progress/credentialing count only the required set** (default mirrors the simplest mental model; optionality is the standard extension without presuming a numeric N-of-M).
- Q: If a member course is later removed or unpublished after a learner already completed it, does that change the learner's program progress or invalidate an already-issued program credential? → A: **Program completion latches like course completion (034): an issued program credential is permanent and is never invalidated, revoked, or re-evaluated by later member-set or course-publication changes; in-flight (not-yet-complete) learners' progress is recomputed against the current required member set** (an earned credential is trustworthy proof and must not be retroactively voided; only un-finished learners see the updated track).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an organization administrator or program author, I want to assemble an ordered
  program from existing published courses and release it, so that learners can follow a structured
  multi-course track instead of unrelated single courses.
  - Acceptance (Given/When/Then):
    - **Given** I am authorized in my organization and have several published courses, **When** I
      create a program with a title and an ordered list of those courses, **Then** a draft program is
      created, scoped to my organization, recording the courses and their intended order.
    - **Given** a draft program that satisfies the required-content rule (a title and at least one
      member course), **When** I publish it, **Then** the program becomes available to learners and an
      announcement of its publication is raised exactly once for downstream consumers.
    - **Given** a program member course that belongs to another organization or is not published,
      **When** I add it, **Then** the action is refused with a clear reason.

- **P2:** As a learner, I want to enroll in a program and be guided through its courses in order, with
  later courses locked until I finish their prerequisite courses, so that I always know what to do
  next and never start a course I am not ready for.
  - Acceptance (Given/When/Then):
    - **Given** a published program in my organization, **When** I enroll in it, **Then** I am enrolled
      in the program and gain access to its first unlocked course; a second enrollment request for the
      same program never creates a duplicate.
    - **Given** I have not completed the prerequisite course(s) for a gated course in the program,
      **When** I try to start that gated course, **Then** access is withheld and I am told which
      prerequisite course(s) I must finish first.
    - **Given** I complete a course that was the prerequisite for a later course, **When** my program
      view refreshes, **Then** the dependent course becomes unlocked and is offered as my next course.

- **P3:** As a learner, I want to see how far I am through a program and which competencies I have
  earned, so that I can gauge my standing and understand what the program is giving me.
  - Acceptance (Given/When/Then):
    - **Given** I am enrolled in a program, **When** I view it, **Then** I see a whole-number share of
      the program completed, a count of courses done versus required, and which competencies I have
      earned so far, composed from my per-course completion.
    - **Given** a course's completion signal reaches done, **When** my program progress is next
      computed, **Then** it reflects that course as complete and never reports above fully complete.

- **P4:** As a learner, I want a single credential awarded when I finish the whole program, so that I
  have trustworthy proof of the complete track — separate from the certificate for each course.
  - Acceptance (Given/When/Then):
    - **Given** I have completed every required course in a program, **When** program completion is
      evaluated, **Then** exactly one program-completion credential is issued to me, recording the
      program, the issuing organization, the issue date, and a unique public verification identifier.
    - **Given** I have not yet completed every required course, **When** program completion is
      evaluated, **Then** no program credential is issued.
    - **Given** a program credential has already been issued to me for a program, **When** issuance is
      re-evaluated, **Then** no second credential is issued and the existing one is returned.

## Functional requirements

- **FR-001:** The system MUST let an authorized author create a program with at minimum a title and an
  ordered list of member courses, scoped to the author's organization, and maintain that order
  explicitly (gap-free, duplicate-free) with the ability to add, reorder, and remove members while the
  program is a draft.
- **FR-002:** The system MUST only accept as a program member a course that exists, is published, and
  belongs to the same organization as the program; it MUST never include a course from another
  organization.
- **FR-003:** The system MUST maintain a draft→published lifecycle for each program, refusing to
  publish a program that does not meet the required-content rule (at least a title and one member
  course), and naming the unmet requirements when it refuses.
- **FR-004:** The system MUST let an author declare that a member course requires the completion of one
  or more other member courses (cross-course prerequisites) before a learner may start it, and MUST
  reject prerequisite declarations that reference a non-member course or that would form a cycle.
- **FR-005:** The system MUST let an author define competencies (skills) and map each competency to the
  member course(s) that confer it, so a program can be described by the competencies it grants.
- **FR-006:** The system MUST let an authorized learner enroll in a published program, producing at most
  one active program enrollment per learner-and-program regardless of how many times enrollment is
  requested.
- **FR-007:** The system MUST grant a member course's per-course access **lazily — only when that course
  unlocks** (its prerequisite course(s) are complete). On program enrollment, only the courses with no
  unmet prerequisites are granted; each remaining course's access is granted at the moment its
  prerequisites are satisfied. In every case access MUST be obtained through the per-course access
  authority (feature 015) rather than by bypassing it, and a still-gated course MUST NOT receive access.
- **FR-008:** The system MUST withhold a gated member course from a learner until the learner has
  completed its prerequisite course(s), and MUST tell the learner which prerequisite course(s) remain
  unfinished; a course with no prerequisites MUST be available immediately on program enrollment.
- **FR-009:** The system MUST treat a member course as "completed" for gating and progress using the
  platform's single course-completion signal, and MUST NOT re-derive course completion independently.
- **FR-010:** The system MUST compute a learner's program progress as the share of the program's
  required courses the learner has completed, expressed as a whole-number percentage that never exceeds
  fully complete, alongside the count of completed versus required courses and the next unlocked
  course; progress MUST be recomputed so it reflects the current member set rather than a stale total.
- **FR-011:** The system MUST expose, for an enrolled learner, the competencies they have earned so far
  — derived from the competencies mapped to the courses they have completed.
- **FR-012:** The system MUST issue at most one active program-completion credential per learner and
  program, only once every required course is complete; repeated issuance evaluations MUST be safe and
  return the existing credential rather than create a duplicate, and MUST NOT issue before the program
  is complete.
- **FR-013:** The system MUST record, for each issued program credential, the learner, the program, the
  issuing organization, the issue date, and a unique, non-guessable public verification identifier; the
  program credential MUST be distinct from, and not replace, the per-course certificates a learner may
  already hold.
- **FR-014:** The system MUST ensure every program, its membership, its prerequisites, its competency
  mappings, every program enrollment, and every program credential belong to exactly one organization,
  and MUST never expose or modify any of them across organizations.
- **FR-015:** The system MUST restrict authoring and lifecycle actions on a program (create, edit
  membership/prerequisites/competencies, publish, unpublish) to authorized program authors and
  organization administrators, refusing the action otherwise.
- **FR-016:** The system MUST raise a durable announcement when a program is published and when a
  learner completes a program, so downstream capabilities (notifications, gamification) can react
  without being contacted directly, and MUST record sensitive program actions (publish, credential
  issuance) so they can later be reviewed.
- **FR-017:** The system MUST let an author mark individual member courses as **optional** (defaulting to
  required), and MUST treat a program as complete when, and only when, the learner has completed every
  **required** (non-optional) member course. Program progress, the completed-versus-required count, and
  program-credential issuance MUST be computed over the required set only; optional courses contribute
  competencies but never gate program completion.
- **FR-018:** Program completion MUST **latch** like course completion: once a learner has earned a
  program-completion credential it is permanent — later removal of a member course, unpublishing of a
  member course, or any other change to the program's member set MUST NOT invalidate, revoke, or trigger
  re-evaluation of that issued credential. For learners who have **not** yet completed the program,
  progress MUST be recomputed against the **current** required member set (so an added or removed
  required course is reflected immediately) without ever exceeding fully complete.

## Key entities (plain-language business concepts)

- **Program (track):** an authored, named, higher-order curriculum belonging to exactly one
  organization; has a title, a description, a draft/published lifecycle state, and an ordered set of
  member courses. Distinct from a course's internal curriculum.
- **Program member:** the inclusion of one existing published course in a program at a given position
  in the program's order; carries its cross-course prerequisites (the other member courses that must be
  completed before it unlocks) and an optional/required flag (required by default; optional members do
  not gate program completion).
- **Competency (skill):** a named capability a program confers, mapped to the member course(s) that
  teach it; a learner earns a competency by completing a mapped course.
- **Program enrollment:** a learner's active membership in a program within one organization; the basis
  for the learner's program progress and the per-course access the program implies; at most one active
  per learner and program.
- **Program progress:** a learner's computed standing in a program — the whole-number share of required
  courses completed, the completed-versus-required count, the next unlocked course, and earned
  competencies; composed from the per-course completion signal, not stored as a separate truth.
- **Program-completion credential:** a single verifiable credential issued once to a learner for
  finishing a whole program; records the program, organization, issue date, and a unique public
  verification identifier; spans courses and is separate from any per-course certificate.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An author can assemble an ordered program from existing courses and release it in 5 steps
  or fewer, and a released program is immediately discoverable by learners in the same organization.
- **SC-002:** 0 gated courses are ever startable by a learner who has not completed the required
  prerequisite course(s); 100% of the time the learner is told which prerequisite course(s) remain.
- **SC-003:** When a learner completes a prerequisite course, the dependent course becomes available as
  the learner's next course in 100% of cases on the next view of the program.
- **SC-004:** A learner's program progress equals the share of required courses they have completed in
  100% of cases, never exceeds fully complete, and reflects the current member set even immediately
  after a course is added to or removed from the program.
- **SC-005:** Re-requesting program enrollment for the same learner and program at least 3 times yields
  exactly 1 active program enrollment.
- **SC-006:** A program-completion credential is issued only after every required course is complete; 0
  program credentials are issued for learners below full program completion, and re-evaluating issuance
  at least 3 times yields exactly 1 credential (the same identifier returned each time).
- **SC-007:** 0 programs, memberships, prerequisites, competency mappings, enrollments, or credentials
  are ever visible, editable, or attributable across organization boundaries.
- **SC-008:** 0 program definitions can be saved with a prerequisite cycle or a prerequisite pointing at
  a course that is not a member of the program.

## Assumptions

- Assumes feature 011 (courses management) is delivered (provides the published courses that become
  program members, their organization scope, and the publication signal a member must satisfy).
- Assumes feature 015 (enrollments & access) is delivered (provides the per-course access authority the
  program composes; a program never bypasses the per-course access decision).
- Assumes feature 016 (progress tracking) and feature 034 (course-completed event) are delivered (034's
  persisted one-time course-completion latch is the single source of truth this slice consumes for both
  cross-course gating and program-progress composition — it does not re-derive course completion).
- Assumes feature 020 (certificates) is delivered (per-course credentials); the spanning
  program-completion credential introduced here reuses the same verifiable-credential pattern but is a
  distinct, additional credential and does not alter per-course certificates.
- Assumes feature 006 (tenancy & organizations) and feature 008 (auth/authorization) are delivered
  (organization scope, the program-author/administrator authorization, and ownership checks).
- Assumes feature 003 (jobs & events foundation) is delivered (the durable announcement mechanism used
  to broadcast program publication and program completion) and feature 025 (audit) realizes the
  append-only trail for sensitive program actions.
- This slice is distinct from feature 012's in-course lesson prerequisites: 012 gates lesson-to-lesson
  within one course; this slice gates course-to-course within one program.
- Product forks resolved in the clarify pass (see Clarifications): program completion rule is **all
  required members, with author-markable optional members** (no numeric N-of-M); per-course enrollment
  is **lazy** (granted as each course unlocks); the prerequisite graph is **free-form** over the member
  set (any acyclic set of earlier-member prerequisites, not strictly linear); and program completion
  **latches** — an issued program credential is never invalidated by later member-set or publication
  changes, while un-finished learners' progress tracks the current required member set.

**Implements** PATHS; **satisfies** Articles II, IV, X, XIV, XV.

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
