# Feature Specification: Course Ratings & Reviews

**Feature ID:** `048-course-ratings-reviews`
**Status:** Draft
**Inputs:** `speckit-prompts/048-course-ratings-reviews/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Enrolled learners rate and review the courses they take, turning lived experience into social proof and
a quality signal: each course shows an average star rating, how many people rated it, and a stream of
written reviews; that aggregate flows onto the course's catalog listing and feeds search ranking so
well-rated courses surface first; and reviews are moderated — reportable, hideable, editable, and
deletable — with an instructor able to respond publicly.

> **Context (why this slice exists):** This is a new capability. The course catalog/search projection
> built in **014 (catalog-search)** carries only title, description, slug, and publish time — it has
> **no rating today** — and **047 (search ranking)** ranks by relevance/recency with no quality
> signal; this slice closes that gap by producing an aggregate rating those features consume. Who may
> review is gated by **015 (enrollments-access)**, which is already the platform authority for whether
> a learner has access to a course (and, with **016 (progress-tracking)**, whether they completed it).
> The moderation flow — report → hide/restore, retain originals, record who acted — follows the pattern
> sketched in **022 (discussions-messaging)** but explicitly deferred there (its FR-011…FR-014 were not
> built), so this slice is the first to deliver it. Learner- and instructor-facing surfaces are
> delivered through **030 (web-experience)**.

## Clarifications

### Session 2026-06-20

- Q: Who is eligible to review — any active enrollment, completion-only, or configurable? → A: **Any active enrollment is eligible by default, with a per-organization toggle to require course completion** (read via 016). Enrollment-based is the industry-standard default; org admins serving graded/certified programs can tighten to completed-only.
- Q: How strongly does rating weigh against keyword relevance and recency in search? → A: **This feature only supplies the aggregate signal; the ranking blend is owned by 047, which applies rating as a tie-breaker/secondary boost after relevance, never overriding a clearly more relevant match.** Rating is a configurable weight in 047, not hard-coded here.
- Q: When a learner unenrolls or is refunded, is their review kept and does it still count? → A: **The review is retained and continues to count toward the aggregate** (the review reflects genuine lived experience and is a tenant-owned content record); access ending does not withdraw past feedback. A DPDP erasure request, however, crypto-shreds the author attribution per the inherited DoD.
- Q: Is a minimum number of ratings required before a public average is shown? → A: **Yes — a public average is shown only once a course has at least a configurable minimum number of counting reviews (default 5); below that, the count is shown but the average is suppressed.** This avoids a single rating defining a course while staying org-tunable.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an enrolled learner, I want to give a course a star rating and an optional written
  review, so that I can share my experience and help others choose.
  - Acceptance (Given/When/Then):
    - **Given** I am eligible to review a course (I have an active enrollment in it within my
      organization), **When** I submit a star rating of 1 to 5 with an optional written comment,
      **Then** my review is recorded against that course, attributed to me, scoped to my organization,
      and counts once toward the course's rating.
    - **Given** I have already reviewed a course, **When** I submit another review for it, **Then** no
      second review is created — my existing review is updated to the new rating and comment.
    - **Given** I am not eligible to review a course (no active enrollment, or the course is in another
      organization), **When** I attempt to review it, **Then** the action is refused and I am told why,
      and no review is created.

- **P2:** As a learner browsing courses, I want to see each course's average rating, how many people
  rated it, and read recent reviews, and I want search to rank well-rated courses higher, so that I can
  judge quality before enrolling.
  - Acceptance (Given/When/Then):
    - **Given** a course with one or more counting reviews, **When** I view it in the catalog listing or
      open its detail, **Then** I see its average star rating and the number of ratings, and I can read
      its reviews in a stable, paged, most-recent-first order.
    - **Given** two otherwise comparable courses where one is better rated, **When** I search and both
      match, **Then** the better-rated course ranks ahead of the other, and a course with no ratings is
      not penalized as if it were poorly rated.
    - **Given** a course in another organization, **When** I view ratings or reviews, **Then** I never
      see that course's reviews or its aggregate.

- **P3:** As an instructor or organization administrator, I want reviews to be moderatable and to be
  able to respond to a review, so that the space stays fair and I can address feedback publicly.
  - Acceptance (Given/When/Then):
    - **Given** a review that violates policy, **When** a member reports it and an authorized moderator
      hides it, **Then** the report is recorded, the hidden review is no longer shown to ordinary
      learners and stops counting toward the course's aggregate, the original content is retained rather
      than destroyed, and the moderation action is recorded against the acting person.
    - **Given** a previously hidden review, **When** an authorized moderator restores it, **Then** it is
      shown again and counts toward the aggregate once more.
    - **Given** a review of a course I own (or any review, for an org admin), **When** I post a response
      to it, **Then** my response appears attached to that review, attributed to me, and a learner may
      not respond as the instructor.

## Functional requirements

- **FR-001:** The system MUST let a learner who is eligible for a course submit a rating of 1 to 5 stars
  with an optional written comment, recorded as that learner's review of that course within their
  organization and attributed to them.
- **FR-002:** The system MUST allow at most one review per learner per course: a learner's repeat
  submission updates their existing review rather than creating a second one, and the action is safe to
  retry (it never produces duplicate reviews).
- **FR-003:** The system MUST confirm eligibility at the moment of review by consulting the platform's
  course-access authority, and MUST refuse a review from anyone not eligible, telling the requester the
  reason. Eligibility is **any active enrollment in the course within the learner's organization by
  default**, with a **per-organization configuration option to require course completion** instead (read
  from the progress-tracking authority, feature 016); the default applies when an organization has not
  changed it.
- **FR-004:** The system MUST maintain, per course, an aggregate rating comprising the average star
  rating, the count of ratings, and the distribution across the 1-to-5 scale, and MUST recompute it
  whenever a counting review is added, changed, hidden, restored, or removed.
- **FR-005:** The system MUST make each course's aggregate rating available to the catalog and search
  experience so it can be shown on course listings and detail views and so that ratings can influence
  search ranking, with no rating from one organization ever affecting another organization's courses.
- **FR-006:** The system MUST supply each course's aggregate rating as a ranking signal such that a
  better-rated course ranks no lower than a comparably-matching poorer-rated course in search, while
  ensuring a course with no ratings is not treated as if it were poorly rated (an absent rating is
  neutral, not zero). This feature owns only the signal; **the blend of rating against keyword relevance
  and recency is owned by feature 047, which applies rating as a secondary boost / tie-breaker after
  relevance (a configurable weight, never overriding a clearly more relevant match).**
- **FR-007:** The system MUST present a course's reviews to people permitted to see them in a stable,
  paged order (most-recent first), each showing its rating, comment, author display, time, and any
  instructor response, and MUST exclude hidden reviews from what ordinary learners see.
- **FR-008:** The system MUST let any member report a review they find objectionable, record the report,
  and surface it to the responsible moderators for action.
- **FR-009:** The system MUST let an authorized moderator (the owning instructor of the course, and
  organization administrators) hide and later restore a review; a hidden review MUST NOT be shown to
  ordinary learners and MUST NOT count toward the aggregate, and its original content MUST be retained
  rather than destroyed.
- **FR-010:** The system MUST let a review's author edit or delete their own review, recompute the
  aggregate accordingly, and indicate when a review has been edited.
- **FR-011:** The system MUST let an authorized moderator (the owning instructor, or an organization
  administrator) post a single response attached to a review, attributed to the responder, and MUST
  refuse a response from a learner posing as the instructor.
- **FR-012:** The system MUST validate and constrain all learner- and instructor-authored content
  (comment bodies, responses) — including length limits and rejection of unsafe content — before it is
  stored or shown to others.
- **FR-013:** The system MUST ensure every review, report, and response belongs to exactly one
  organization and one course, and MUST never let a person read or act on rating content belonging to
  another organization.
- **FR-014:** The system MUST record moderation actions (hide, restore) and review removals as sensitive,
  reviewable actions attributable to the acting person.
- **FR-015:** The system SHOULD announce a business event when a new review is posted, so other
  capabilities (e.g. informing the instructor) can react without this feature contacting them directly.
  *(Notification wiring to the instructor is an optional follow-up; the event is the contract.)*
- **FR-016:** The system MUST **retain a learner's review, and keep it counting toward the aggregate,
  when that learner's access to the course later ends** (unenrollment or refund) — a past review reflects
  genuine lived experience and remains a tenant-owned content record; only an authored DPDP erasure
  request removes it (via crypto-shredding of author attribution per the inherited Definition of Done),
  not the mere loss of access.
- **FR-017:** The system MUST suppress a course's **public average** until the course has at least a
  **configurable minimum number of counting reviews (default 5)**; below that threshold the rating count
  MAY be shown but the average and any rating-based search boost MUST be withheld, so a single rating
  never defines a course. The minimum is a per-organization setting defaulting to 5.

## Key entities (plain-language business concepts)

- **Review:** one learner's evaluation of one course — a star rating (1-5), an optional written comment,
  the author, a created and last-edited time, and a state (visible or hidden); belongs to exactly one
  organization and one course; at most one per `(organization, course, learner)`.
- **Rating Aggregate:** the per-course summary derived from its counting reviews — average rating,
  number of ratings, and the distribution across the 1-to-5 scale; the value the catalog and search
  consume. The average is exposed publicly only once the count meets the configurable minimum (default
  5); below it the count may show but the average is suppressed.
- **Review Report:** a member's flag that a review is objectionable — who reported it, the review, a
  reason, and the time — surfaced to moderators.
- **Instructor Response:** a single reply attached to a review, authored by the owning instructor or an
  organization administrator, attributed to its author.
- **Eligibility (rule):** the condition checked at review time — the learner has the required access to
  the course (active enrollment, and optionally completion) within the same organization — that decides
  whether they may review.
- **Course (referenced):** the offering being rated; must belong to the same organization as the review;
  its access state is read through the platform's course-access authority.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An eligible learner can rate and review a course they are taking in 3 steps or fewer, and a
  second submission by the same learner for the same course never increases that course's rating count.
- **SC-002:** A course's displayed average and rating count match the actual set of counting reviews
  100% of the time across the test suite, including immediately after a review is added, edited, hidden,
  restored, or deleted.
- **SC-003:** 0 reviews, reports, responses, or aggregates from another organization are ever read,
  shown, or counted across the full test suite.
- **SC-004:** 100% of review attempts by an ineligible person are refused with the specific reason named.
- **SC-005:** A hidden review disappears from ordinary learners' view and stops counting toward the
  aggregate within 5 seconds of being hidden, and its original content remains retrievable for review.
- **SC-006:** Across a representative set of searches, a better-rated course never ranks below a
  comparably-matching poorer-rated course, while an unrated course is never ranked as though it were
  rated zero.
- **SC-007:** 100% of attempts by a learner to respond to a review as the instructor are refused.
- **SC-008:** Every hide, restore, and removal of a review is recorded as a reviewable action naming who
  acted and when, with 0 such actions unrecorded across the test suite.

## Assumptions

- Assumes feature **006** (tenancy & organizations) is delivered (the organization every review,
  aggregate, and report is scoped to, and the tenant context).
- Assumes feature **008** (auth, identity & authorization) is delivered (learner/instructor/admin roles,
  the acting principal, and resource-scoped authorization for moderation and instructor response).
- Assumes feature **015** (enrollments-access) is delivered (the course-access authority this feature
  consults to decide review eligibility, and course ownership for moderator authority).
- Assumes feature **016** (progress-tracking) is delivered if the resolved eligibility rule requires
  course completion rather than mere enrollment (provides the completion signal).
- Assumes features **014** (catalog-search) and **047** (search ranking) consume the per-course
  aggregate this feature produces — 014 to display it and 047 to weigh it in ranking; this feature owns
  the rating signal but not the final ranking blend.
- Assumes feature **003** (jobs & events foundation) is delivered (the outbox used to announce a new
  review exactly once and to recompute aggregates off the request path) and feature **025**
  (audit-logging) records moderation actions.
- Assumes features **021/033** (notifications + wiring) would deliver an optional "your course was
  reviewed" notification to the instructor as a follow-up; the review event is the integration contract.
- Product forks previously open are now resolved (see Clarifications): eligibility is any active
  enrollment by default with a per-organization completed-only toggle (FR-003); the search-ranking blend
  stays owned by 047 with rating supplied as a configurable secondary boost (FR-006); a review is
  retained and keeps counting when access ends (FR-016); and a public average is shown only once a
  course has at least a configurable minimum (default 5) counting reviews (FR-017).

**Implements** RATINGS; **satisfies** Articles IV, V, VI, X, XVI (and II/IX for moderation audit,
VII/XIV for the review event and aggregate recompute, enforced via the inherited Definition of Done).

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
