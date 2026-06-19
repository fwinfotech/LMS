# Feature Specification: Web Experience (Learner + Instructor)

**Feature ID:** `030-web-experience`
**Status:** Implemented
**Inputs:** `speckit-prompts/030-web-experience/specify.md`

> Tech-AGNOSTIC. Describes behavior and outcomes. Cross-cutting requirements are inherited from the
> Definition of Done below; this spec describes only what is unique to this feature.

## Summary

A polished, calm, fast, and accessible web application that brings the learner and instructor
experiences into one role-aware shell — a home that lets a learner continue learning and see their
courses, deadlines, announcements, and streak; a way to move into a course and complete its lessons;
and role-aware navigation that reaches instructor surfaces — all in light or dark and usable with
assistive technology, adding no new business rules of its own.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want a home that lets me continue where I left off and see my courses,
  upcoming deadlines, recent announcements, and my streak, and a way to move into a course and complete
  its lessons, so that I can keep making progress without hunting around.
  - Acceptance (Given/When/Then):
    - Given I am a signed-in learner with at least one in-progress course, When I open my home, Then I
      see a "continue learning" entry for my most recent course, my enrolled courses, my upcoming
      deadlines, my latest announcements, and my current streak.
    - Given my home is showing, When I choose "continue learning", Then I am taken to the course I should
      resume in 1 step.
    - Given I am inside a course, When I view its lessons and mark a lesson complete, Then my progress for
      that course updates and is reflected when I return to my home.
    - Given I have no enrolled courses yet, When I open my home, Then I see a clear, friendly empty state
      that points me to find a course rather than a blank screen.

- **P2:** As a learner, I want to discover and enroll in courses and move through a course's lessons, so
  that I can begin and continue learning. *(As-built: catalog discovery/search, enroll, and a course
  player with progress + mark-complete are shipped; timed assessment-taking, grades, certificates, and
  calendar surfaces are deferred — see Assumptions.)*
  - Acceptance (Given/When/Then):
    - Given I am browsing the catalog, When I search by a term, Then I see only courses I am permitted to
      see that match, and an empty state when none match.
    - Given a published course I am not yet enrolled in, When I enroll, Then my enrollment is recorded and
      the course appears among my courses without a duplicate on a repeat action.

- **P3:** As an instructor (or staff), I want one navigation that reflects my teaching role and gives me
  a path into teaching surfaces, plus a remembered light/dark appearance, so that I can run my teaching
  from a single calm workspace.
  - Acceptance (Given/When/Then):
    - Given I am signed in as an instructor or admin, When I open the app, Then the navigation reflects my
      staff role and offers a teaching destination that a learner is not offered.
    - Given I switch the theme between light and dark, When I navigate the app, Then the appearance respects
      my choice and the choice is remembered on my next visit.

## Functional requirements

- **FR-001:** The system MUST present each signed-in person a home appropriate to their role, and MUST
  show a learner their continue-learning entry, enrolled courses, an upcoming-deadlines area, and
  at-a-glance counts (active courses, enrollments, available courses), drawn from their own data only.
- **FR-002:** The system MUST provide a single navigation shell whose available destinations reflect the
  person's role — learners get learning destinations (home, catalog); staff (instructor/admin/owner) also
  get a teaching destination — and MUST never offer a destination the person's role does not grant.
- **FR-003:** The system MUST let a learner resume their most recent course in a single action from home.
- **FR-004:** The system MUST provide a course view that presents a course's content and progress, lets a
  learner move through it, and lets a learner record completion of a lesson, after which their course
  progress updates.
- **FR-005:** The system MUST let a learner discover published courses via a catalog with a search/filter
  term, showing only courses the person is permitted to see.
- **FR-006:** The system MUST let a learner enroll in a published course such that a repeated enroll action
  does not create a duplicate enrollment and does not lose the learner's place.
- **FR-007:** The system MUST keep a learner's lesson-completion safe so that an accidental repeat action
  does not corrupt or duplicate their recorded progress.
- **FR-008:** The system MUST sign a person in (organization + email + password), keep their session alive
  by transparently renewing it when it expires, and sign them out — without exposing the renewal to the
  person mid-task.
- **FR-009:** The system MUST redirect an unauthenticated visitor to sign in before reaching any protected
  destination, and MUST return them into the app once signed in.
- **FR-010:** The system MUST present a clear loading state while content is being retrieved, a clear and
  recoverable error state when retrieval fails, and a clear, friendly empty state when a person has no
  items, for every primary surface.
- **FR-011:** The system MUST distinguish, in what it shows a person, the difference between not being
  permitted to see something, an action conflicting with the current state of the thing, and invalid
  input, and MUST guide the person toward the appropriate next step rather than showing a raw failure.
- **FR-012:** The system MUST offer a light and a dark appearance, let a person switch between them, and
  remember that choice for their next visit, and MUST reduce or remove non-essential motion when the
  person prefers reduced motion.
- **FR-013:** The system MUST be operable and understandable by people using a keyboard only or a screen
  reader, including perceivable focus, meaningful labels, and sufficient contrast on primary surfaces.
- **FR-014:** The system MUST present text, dates, times, and numbers localized to the person's chosen
  language and region (English and Hindi), with dates/times in their timezone and amounts INR-aware,
  defaulting to the platform primary language where a preference is absent.
- **FR-015:** The system MUST show only data belonging to the person's current organization and current
  role, with the backend as the enforcement authority, and MUST not surface any other organization's or
  person's data anywhere in the experience.
- **FR-016 (inferred, deferred):** The full vision also calls for timed assessment-taking with a question
  navigator and idempotent submission, grades + downloadable certificates, a timezone-correct calendar, a
  global search/command palette, a notifications center with unread count, and messages/announcements.
  These surfaces are specified but NOT in the 030 as-built scope; they are documented follow-ups consuming
  already-delivered backend capabilities 017-024. [NEEDS CLARIFICATION: the precise MVP surface set and the
  per-surface empty/loading/error catalog for the first release — resolved as-built to the P1 home, catalog,
  course player, sign-in, and role-aware shell.]

## Key entities (plain-language business concepts)

- **Person & Role Context:** the signed-in person, their current organization, role (learner or staff),
  and remembered preferences (theme, language); determines which navigation and surfaces are available.
- **Home Summary:** the personalized at-a-glance view — continue-learning entry, enrolled courses,
  upcoming-deadlines area, and counts — assembled from the person's own data.
- **Navigation Shell:** the consistent frame around every screen — role-aware destinations, organization/
  user indicator, search entry, and theme control.
- **Catalog View:** the searchable list of published courses a person is permitted to discover and enroll in.
- **Course View:** the presentation of a course's content and progress a learner moves through and marks
  complete.
- **Surface State:** the loading, empty, error, and ready conditions a surface can be in, so the
  experience always shows something purposeful.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A returning learner can resume their most recent course from home in 1 action.
- **SC-002:** A signed-in person reaches any of their permitted primary destinations (home, catalog, a
  course, or, for staff, the teaching surface) in 2 navigation steps or fewer.
- **SC-003:** 95% of primary screens show first meaningful content within 2.5 seconds on a typical
  broadband connection.
- **SC-004:** 0 instances across the test suite of a person being shown a destination or data item they
  are not permitted to see, including any other organization's or person's data.
- **SC-005:** 100% of primary surfaces present a distinct loading, empty, and error state in their
  respective conditions, with the error state offering a way to retry or recover.
- **SC-006:** Primary screens pass automated accessibility checks with 0 critical violations and every
  primary task is completable using only a keyboard. *(inferred target; Playwright + axe e2e is a
  documented follow-up.)*
- **SC-007:** A person can switch between light and dark appearance in 1 action, and that choice is still
  in effect on their next visit 100% of the time.
- **SC-008:** A learner can enroll in a course with at most 1 duplicate enroll action producing 0
  duplicate enrollments.
- **SC-009:** A learner's home reflects newly recorded lesson completion within 5 seconds of returning,
  via cache invalidation/refetch.
- **SC-010:** An expired session is renewed transparently on the next request with 0 mid-task sign-outs
  when a valid renewal credential exists; reuse of a renewal credential signs the person out safely.

## Assumptions

- Assumes feature 005 (frontend foundation) is delivered — the web application shell, routing, server-state
  plumbing, design-system/theming providers, language/region scaffolding, the auth-aware transport with
  401→refresh and route guards, and typed-error handling this experience builds on.
- Assumes feature 004 (design system) is delivered — visual tokens, light/dark palette, typography, the
  motion system honoring reduced-motion, and the shared `@repo/ui-web` components this experience composes.
- Assumes backend capabilities 011-024 are delivered and expose the data/actions surfaces present here
  (courses/lessons, catalog/search, enrollment/progress; and — for the deferred surfaces — assessments/
  submissions, grading, certificates, notifications, discussions/messages, calendar, streaks). This feature
  assembles and polishes surfaces and adds no new business rules of its own.
- Assumes feature 007 (i18n/localization) is delivered — language/region resolution, timezone rendering,
  and currency/number formatting.
- This feature owns only the learner and instructor web surfaces; the admin console is feature 031 and the
  mobile app is feature 032.
- As-built scope (resolving the inline [NEEDS CLARIFICATION] markers): the shipped first release is the
  role-aware navigation shell, sign-in with transparent refresh, the route guard, the learner home, the
  catalog (search + enroll), and the course view (progress + mark-complete), each with loading/empty/error
  states. The remaining specified surfaces (assessment-taking, grades, certificates, calendar, global
  search/command palette, notifications center, messages/announcements) are documented follow-ups. Pixel-
  perfect re-skinning of the shipped surfaces landed in companion features 034-035.

**Implements** UX-W; **satisfies** Articles XVI, XIX.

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
