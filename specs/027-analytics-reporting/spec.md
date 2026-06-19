# Feature Specification: Analytics & Reporting

**Feature ID:** `027-analytics-reporting`
**Status:** Implemented
**Inputs:** `speckit-prompts/027-analytics-reporting/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Admins and instructors see learning analytics — enrollment trends, course-completion summaries, role
distribution, and an operational platform-health view — and can export a report as a file, so they can
steer learning outcomes and triage operational problems. These read-heavy reports run off the everyday
transactional path so they never slow down enrolling, submitting, grading, or viewing content, and
every figure reflects only the viewer's own organization and only the resources the viewer is allowed
to see.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an organization admin, I want an overview of my organization's key learning metrics
  — enrollment trend over a time window, per-course completion, and role distribution — so that I can
  understand engagement at a glance.
  - Acceptance (Given/When/Then):
    - Given I am an admin of an organization with enrollments and completions, When I open the
      overview, Then I see an enrollment trend across a date window plus per-course completion figures,
      and every number reflects only my own organization.
    - Given another organization has activity, When I view my overview, Then none of its data appears
      in any figure.
    - Given I narrow the time window, When the trend refreshes, Then the figures recompute for the
      selected window.
- **P2:** As an instructor, I want analytics scoped to only the courses I own — enrollment and
  completion — so that I can intervene where learners are struggling.
  - Acceptance (Given/When/Then):
    - Given I own one or more courses, When I open course analytics, Then I see enrollment and
      completion figures only for courses I own and none for courses owned by others.
    - Given a course I do not own, When I attempt to view its analytics, Then access is refused.
    - Given I am a learner (not staff), When I attempt to open any analytics, Then access is refused.
- **P3:** As an admin or instructor, I want to export a report I can view as a file, so that I can
  share it or analyze it elsewhere.
  - Acceptance (Given/When/Then):
    - Given a completion report on screen, When I export it, Then I receive a tabular file whose rows
      match the on-screen figures for the same scope and authorization.
- **P3:** As a platform administrator, I want a platform-health view of operational indicators —
  background-work backlog, failures, and dead-letter counts, and processed-message totals — so that I
  can spot and triage operational problems.
  - Acceptance (Given/When/Then):
    - Given the platform is running, When I (a platform administrator) open the health view, Then I see
      current operational counts.
    - Given I am an organization admin (not a platform administrator), When I open the health view,
      Then access is refused.

## Functional requirements

- **FR-001:** The system MUST present staff an organization overview covering at least an enrollment
  trend over a chosen window, per-course completion (enrolled vs completed with a completion rate), and
  role distribution.
- **FR-002:** The system MUST scope instructor analytics to only the courses they own (enrollment and
  completion), never exposing courses owned by others.
- **FR-003:** The system MUST let a user choose the trailing-day window for the enrollment trend and
  recompute the figures for the chosen window (bounded to a sane range).
- **FR-004:** The system MUST compute completion per course as a comparison of enrolled learners vs
  learners who completed (a cohort-completion summary).
- **FR-005:** The system MUST compute every figure from only the requesting user's organization and
  never expose another organization's data.
- **FR-006:** The system MUST refuse a user access to analytics for resources they are not authorized
  to view (an instructor viewing a course they do not own; a learner viewing any analytics).
- **FR-007:** The system MUST let an authorized user export the completion report as a downloadable
  tabular file whose contents match the figures for the same scope and authorization.
- **FR-008:** The system MUST run all reporting reads off the transactional path so producing reports
  does not degrade the responsiveness of everyday actions (enroll, submit, grade, view).
- **FR-009:** The system MUST restrict role distribution to organization administrators.
- **FR-010:** The system MUST provide a platform-health view of operational indicators —
  background-work backlog (pending), failed and dead-lettered work, and processed-message totals —
  restricted to platform administrators.
- **FR-011:** *(inferred)* The system MUST emit figures with parameterized, injection-safe scope
  filters so that user-supplied window/scope inputs cannot alter the query shape.
- *(plan-only, not implemented this slice)* Cohort-definition reports, background large-export
  notification, audit of report/export generation, localized/timezone-correct number formatting, and a
  refresh-staleness indicator — see Assumptions and the gaps note.

## Key entities (plain-language business concepts)

- **Enrollment-trend point:** a day plus the count of new enrollments on that day, within scope.
- **Course-completion row:** a course with its enrolled count, completed count, and completion rate.
- **Role distribution:** a map of role → count of accounts in the organization.
- **Platform-health indicator:** a named operational count (pending/failed/dead background work,
  processed messages) for the whole platform.
- **Report export:** a tabular (comma-separated) document produced from a report the viewer can see.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An admin can open the organization overview and see enrollment trend, completion, and
  role distribution.
- **SC-002:** An instructor sees completion figures for exactly the courses they own and none they do
  not — verified across two instructors in one organization.
- **SC-003:** 100% of figures and exports reflect only the viewer's own organization, verified across
  at least two organizations with overlapping activity.
- **SC-004:** Reporting reads run off the transactional path so the heaviest report does not block
  everyday actions.
- **SC-005:** An export's rows match the on-screen completion figures for the same scope in 100% of
  checked cases.
- **SC-006:** 0 instances of an instructor viewing analytics for a course they do not own across the
  test suite, and 0 instances of a learner reaching any analytics.
- **SC-007:** The platform-health view is reachable only by a platform administrator (an organization
  admin is refused).

## Assumptions

- Assumes feature 002 (database foundation) is delivered — provides the data store and read-replica
  routing for heavy reporting (reporting falls back to the primary when no replica is configured).
- Assumes feature 003 (jobs & events foundation) is delivered — provides the outbox/processed-message
  signals that power the platform-health view.
- Assumes feature 006 (tenancy) is delivered — provides the organization scoping every figure relies on.
- Assumes features 015–020 supply the enrollment, lesson-completion, course, and account activity the
  metrics summarize; where an upstream signal is absent, its figure is simply 0 rather than incorrect.
- Defaults: enrollment trend defaults to a trailing 30-day window (bounded 1–365); exports default to a
  comma-separated tabular file; figures are computed live on read (no rollup cache this slice).

**Implements** ANL, OBS; **satisfies** Articles IX, VII, XIII (and IV, V, XII, XVII cross-cutting).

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
