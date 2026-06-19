# Feature Specification: Instructor Gradebook & Cohort Dashboard

**Feature ID:** `046-instructor-gradebook`
**Status:** Draft
**Inputs:** `speckit-prompts/046-instructor-gradebook/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Give a course's owning instructor (and an organization administrator) a teaching cockpit for the
courses they teach: a roster of who is enrolled, a gradebook grid of every learner against every
assessment, a cohort-progress dashboard, a single-learner drill-down, and an export — all composed
read-only from data the platform already holds, scoped to the viewer's own organization and only the
courses they are allowed to see, and run off the everyday transactional path so they never slow down
enrolling, submitting, grading, or viewing content.

> **Context (why this slice exists):** the read-side teaching view is split across three features that
> each deliberately stopped short of it. Feature 027 (analytics & reporting) delivers only **aggregate
> per-course completion** (enrolled vs completed counts) — no per-learner roster and no gradebook.
> Feature 016 (progress tracking) computes each learner's course-progress but states it has **no
> teacher/admin-facing view of learner or cohort progress**. Feature 015 (enrollments & access)
> **deferred the admin/instructor course-roster list endpoint** (it ships only the learner's own list).
> Grades exist per submission (feature 019; its write-side console is feature 041) but are never
> assembled into a learner × assessment grid. This slice closes those four gaps by composing the
> existing enrollment, progress, completion, and grade data into the instructor-facing views, without
> introducing any new source of truth.

## Clarifications

### Session 2026-06-20

- Q: What signal defines a "stalled" / "at-risk" learner on the cohort dashboard? → A: "Not-started" = an
  active enrollment at zero course-progress; "stalled" = an active, not-yet-completed enrollment whose
  last learning activity is older than a configurable inactivity window (default 14 days) (standard
  inactivity-based at-risk signal; configurable so institutions can tune to their cadence; expected-pace
  modeling deferred as it needs course schedules this slice does not hold).
- Q: Are withdrawn learners included in the roster/gradebook by default? → A: Excluded by default; shown
  only on explicit filter and visibly marked as withdrawn (teaching views are about the active cohort;
  fail-closed toward not surfacing departed learners' data unless deliberately requested).
- Q: Is an overall course grade presented per learner, and how is it computed? → A: Yes — an unweighted
  points total: sum of earned points over graded assessments against the sum of their maxima, ungraded
  assessments excluded and the figure marked provisional until all are graded (most standard,
  least-presumptuous roll-up; weighting can be layered later without changing cell semantics).
- Q: Does the export carry learner personal data, and is it consent-gated? → A: Yes, name and email only;
  not separately consent-gated but restricted to an already-authorized instructor/admin within their own
  organization, scope-enforced, and audited (exporting one's own cohort roster is a legitimate teaching
  purpose under DPDP; minimized to name+email, tenant-bounded, and logged rather than blocked).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want a roster of the learners in a course I own, each with their
  enrollment status and how far through the course they are, so that I can see who is in my class and
  who is falling behind.
  - Acceptance (Given/When/Then):
    - **Given** I own a course with enrolled learners, **When** I open its roster, **Then** I see each
      learner with their identity, enrollment status, when they enrolled, and their course-progress
      figure — and only learners of my own organization.
    - **Given** a course I do not own, **When** I attempt to open its roster, **Then** access is refused.
    - **Given** I am a learner (not staff), **When** I attempt to open any roster, **Then** access is
      refused.

- **P1 (MVP):** As an instructor, I want a gradebook grid of the learners in my course against each of
  its assessments, so that I can see at a glance who has been graded, who is awaiting grading, and who
  has not attempted each assessment.
  - Acceptance (Given/When/Then):
    - **Given** my course has published assessments and enrolled learners, **When** I open the
      gradebook, **Then** I see one row per learner and one column per assessment, and each cell shows
      that learner's standing on that assessment — not-attempted, submitted-awaiting-grade, or graded
      with an earned-versus-maximum result.
    - **Given** a learner has been graded on an assessment, **When** I view their cell, **Then** I see
      the earned score against the maximum for that assessment.
    - **Given** another organization has activity, **When** I view the gradebook, **Then** none of its
      learners, assessments, or grades appear.

- **P2:** As an instructor or admin, I want a cohort-progress dashboard for a course, so that I can
  understand how the class as a whole is doing and where to intervene.
  - Acceptance (Given/When/Then):
    - **Given** a course with enrolled learners at varying progress, **When** I open the cohort
      dashboard, **Then** I see how many learners have completed the course, the distribution of
      learner progress across the cohort, and a typical (average) progress figure.
    - **Given** learners who have not started or have stalled, **When** I view the dashboard, **Then**
      they are surfaced as a count I can act on — "not-started" being any active enrollment with zero
      course-progress, and "stalled" being any active, not-yet-completed enrollment whose last learning
      activity is older than a configurable inactivity window (default 14 days).

- **P2:** As an instructor, I want to drill into one learner's standing in a course, so that I can have
  a specific conversation or decide on an intervention.
  - Acceptance (Given/When/Then):
    - **Given** a learner enrolled in my course, **When** I open their drill-down, **Then** I see their
      course-progress percentage, completed-versus-total countable lessons, and their per-assessment
      status and grade — all for that one learner in that one course.

- **P3:** As an instructor or admin, I want to export the gradebook (and roster) as a file, so that I
  can share it or analyze it elsewhere.
  - Acceptance (Given/When/Then):
    - **Given** a gradebook on screen, **When** I export it, **Then** I receive a tabular file whose
      rows match the on-screen figures for the same course, scope, and authorization.

## Functional requirements

- **FR-001:** The system MUST present an authorized viewer the roster of a course — the learners
  enrolled in it — with each learner's identity, enrollment status, the moment they enrolled, and their
  current course-progress figure.
- **FR-002:** The system MUST present an authorized viewer a gradebook for a course as a grid of its
  enrolled learners against its published assessments, where each cell conveys that learner's standing
  on that assessment: not-attempted, submitted-and-awaiting-a-result, or graded with an earned score
  against a maximum.
- **FR-003:** The system MUST derive every cell, roster row, and figure from the platform's existing
  enrollment, progress, completion, and grade data, introducing no new authoritative record of
  enrollment, progress, completion, or grades.
- **FR-004:** The system MUST present an authorized viewer a cohort-progress view for a course covering
  at least the count of learners who have completed the course, the distribution of learner
  course-progress across the cohort, and a typical (average) progress figure.
- **FR-005:** The system MUST present an authorized viewer a per-learner drill-down for one learner in
  one course covering their course-progress percentage, completed-versus-total countable lessons, and
  their per-assessment status and grade.
- **FR-006:** The system MUST scope every view so an instructor reaches only courses they own, an
  organization administrator reaches any course within their own organization, and a learner reaches
  none of these views.
- **FR-007:** The system MUST compute every figure from only the requesting viewer's organization and
  MUST never expose another organization's learners, assessments, grades, or progress.
- **FR-008:** The system MUST run all of these reads off the everyday transactional path so producing
  them does not degrade the responsiveness of enrolling, submitting, grading, or viewing content.
- **FR-009:** The system MUST let an authorized viewer export the gradebook (and/or roster) as a
  downloadable tabular file whose rows match the on-screen figures for the same course, scope, and
  authorization.
- **FR-010:** The system MUST present figures consistently with the authoritative completion fact, so a
  learner shown as having completed the course matches the platform's single completion signal rather
  than a separately re-derived one.
- **FR-011:** When a course's assessment set or lesson set changes, the system MUST reflect the current
  set on the next read (a removed assessment no longer appears as a column; progress reflects the
  current countable lessons) rather than a stale shape.
- **FR-012:** *(inferred)* The system MUST emit these views with parameterized, injection-safe scope
  filters so that a viewer-supplied course or learner selector cannot alter the shape of the underlying
  query.
- **FR-013:** The roster and gradebook MUST default to showing only active enrollments; withdrawn
  enrollments MUST be excluded by default and surfaced only when the viewer explicitly requests them
  via a filter, and when shown MUST be visibly marked as withdrawn so they are not mistaken for active
  learners.
- **FR-014:** The gradebook MUST present, alongside the per-assessment cells, a per-learner overall
  figure computed as the sum of that learner's earned points across all graded assessments against the
  sum of the maxima of those same graded assessments (an unweighted points total, with not-yet-graded
  and not-attempted assessments excluded from both sums and the figure marked provisional while any
  assessment remains ungraded). This slice performs no weighted or category-based roll-up; weighting MAY
  be added by a later slice without changing the cell semantics.
- **FR-015:** The export MUST default to carrying learner personal data (name and email) so it is usable
  as a teaching artifact, but only because it is produced for, and downloaded by, an already-authorized
  instructor or organization administrator about learners within their own organization; it MUST NOT
  cross organization boundaries, MUST honor the same scope and authorization as the on-screen view, MUST
  write an audit record of who exported which course's data and when, and MUST NOT include any learner
  excluded by withdrawn-enrollment scoping. The export MUST NOT carry personal data beyond name and
  email (no phone, address, or other profile fields).

## Key entities (plain-language business concepts)

- **Roster entry:** one enrolled learner in a course — their identity, enrollment status (active or
  withdrawn), when they enrolled, and their current course-progress figure; belongs to one
  organization.
- **Gradebook cell:** the intersection of one learner and one assessment in a course, conveying a
  status (not-attempted, submitted-awaiting-result, graded) and, when graded, an earned score against a
  maximum — read from the grade carried on that learner's submission, never stored anew here.
- **Gradebook grid:** the assembled matrix of roster entries (rows) against a course's published
  assessments (columns), plus a per-learner overall figure (unweighted earned-vs-maximum points total
  across that learner's graded assessments, marked provisional while any assessment is ungraded).
- **Cohort progress summary:** for one course, the completed count, the distribution of learner
  course-progress, a typical progress figure, a count of not-started learners (active enrollments at
  zero progress), and a count of stalled learners (active, not-yet-completed enrollments inactive
  beyond the configurable inactivity window, default 14 days).
- **Learner drill-down:** for one learner in one course, their course-progress, completed-versus-total
  countable lessons, completed-lesson list, and per-assessment status and grade.
- **Gradebook export:** a tabular document produced from a gradebook (or roster) the viewer is
  authorized to see, whose rows match the on-screen figures for the same scope; carries learner name and
  email (no other personal data), stays within the viewer's organization, and is recorded as an audit
  event naming the exporter, course, and time.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An authorized instructor can open a course's roster and see every enrolled learner with
  their status, enrollment time, and progress in a single view.
- **SC-002:** The gradebook shows exactly one row per enrolled learner and one column per published
  assessment, and every cell's status matches that learner's actual standing on that assessment in 100%
  of checked cases.
- **SC-003:** An instructor sees rosters, gradebooks, and dashboards for exactly the courses they own
  and none they do not — verified across two instructors in one organization.
- **SC-004:** 100% of figures and exports reflect only the viewer's own organization, verified across at
  least two organizations with overlapping activity; 0 cross-organization learners, grades, or progress
  appear.
- **SC-005:** 0 instances of an instructor reaching a roster/gradebook/dashboard for a course they do
  not own, and 0 instances of a learner reaching any of these views, across the test suite.
- **SC-006:** An export's rows match the on-screen gradebook (or roster) figures for the same course and
  scope in 100% of checked cases.
- **SC-007:** A learner shown as having completed a course in the cohort dashboard matches the
  platform's single completion signal in 100% of checked cases.
- **SC-008:** Producing the heaviest of these views does not block or measurably slow everyday actions
  (enroll, submit, grade, view content).

## Assumptions

- Assumes feature 015 (enrollments & access) is delivered — provides the enrollment records (learner,
  course, status, enrolled-at) the roster is built from; this slice supplies the admin/instructor
  course-roster read that 015 deferred.
- Assumes feature 016 (progress tracking) is delivered — provides each learner's computed
  course-progress (percentage, completed-versus-countable lessons, completed-lesson set); this slice is
  the teacher/cohort-facing view 016 explicitly did not build.
- Assumes feature 034 (course-completed event) is delivered — provides the single authoritative
  completion fact the cohort "completed" count and drill-down rely on, so completion is read, not
  re-derived.
- Assumes feature 019 (grading workflows) is delivered — grades are carried on each learner's
  submission (earned, maximum, graded flag, optional feedback); this slice reads them per learner per
  assessment but never writes or recomputes a grade (the write side is the grading console, feature
  041).
- Assumes feature 017 (assessments & quizzes) is delivered — provides the published assessments that
  become the gradebook's columns and the per-assessment maximum.
- Assumes feature 027 (analytics & reporting) is delivered — provides the instructor-owns-course /
  org-admin scoping and the off-transactional-path read approach this slice extends from aggregate
  completion to a per-learner roster and gradebook.
- Assumes feature 006 (tenancy) and feature 008 (auth) are delivered — provide the organization scope
  every figure relies on and the resource-scoped authorization (instructor-owns-course, admin override,
  learners refused).
- Defaults: figures are computed live on read from the authoritative data (no separate rollup cache
  this slice); the export defaults to a comma-separated tabular file carrying learner name and email,
  scoped and audited per FR-015. Withdrawn enrollments are excluded by default (FR-013); the overall
  per-learner figure is an unweighted earned-vs-maximum points total over graded assessments (FR-014);
  the stalled signal is inactivity beyond a configurable window defaulting to 14 days.

**Implements** GRADEBOOK; **satisfies** Articles IV, V, IX, X, XIX.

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
