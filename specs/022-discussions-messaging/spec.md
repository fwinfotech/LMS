# Feature Specification: Discussions & Messaging

**Feature ID:** `022-discussions-messaging`
**Status:** Implemented (partial — see Assumptions / gaps)
**Inputs:** `speckit-prompts/022-discussions-messaging/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

People in a course can talk to each other and to their instructors: each course has discussion
threads where learners ask questions and discuss material, and instructors and organization admins
can post announcements that appear in the course. All conversation is scoped to one organization and
to one course, is aware of each person's role and course access, and is refused to anyone without
access to that course.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner enrolled in a course, I want to open a discussion thread, post a
  message, and reply to others, so that I can ask questions and learn together with my classmates
  and instructor.
  - Acceptance (Given/When/Then):
    - Given I am enrolled in a course (or am its owning instructor / an org admin), When I open the
      course discussion area, Then I see that course's threads and can create a new thread with a
      subject and an opening message.
    - Given an existing thread in a course I have access to, When I post a reply, Then my reply
      appears in that thread attributed to me, in posting order, visible to others with access.
    - Given I am not enrolled in and do not own a course, When I attempt to view or post in its
      discussions, Then the action is refused and I see nothing from that course's discussions.

- **P3 (announcements slice):** As an instructor or organization admin, I want to post an
  announcement in a course, so that I can broadcast important information that appears prominently in
  the course's discussion area for everyone with access.
  - Acceptance (Given/When/Then):
    - Given I am the owning instructor of a course (or an org admin), When I post an announcement to
      that course, Then it appears in the course's discussion area distinguished from ordinary
      threads.
    - Given I am an enrolled learner (not staff), When I attempt to post an announcement, Then the
      action is refused.

- **P2 (direct messaging) — NOT IMPLEMENTED in this slice (inferred).** Private inbox and direct
  messages are described in the source prompt but are not part of the built capability; see
  Assumptions.

## Functional requirements

- **FR-001:** The system MUST let an authorized member of a course create discussion threads within
  that course, each with a subject and an opening message, and MUST list a course's threads to
  people who have access to that course.
- **FR-002:** The system MUST let authorized course members post replies to a thread, attribute each
  post to its author, and preserve posting order. *(Implemented as a flat course forum; the source's
  [NEEDS CLARIFICATION] on flat-vs-Q&A was resolved to **flat forum**.)*
- **FR-003:** The system MUST restrict who may read and post in a course's discussions to people
  with access to that course (its enrolled learners, its owning instructor, and organization admins),
  and MUST never expose one course's discussions to people without access to that course.
- **FR-008:** The system MUST let an authorized instructor or organization admin post an
  announcement to a course, recorded as an announcement-kind thread that appears in that course's
  discussion area; learners MUST NOT be able to post announcements.
- **FR-010:** The system MUST validate and constrain all member-authored content (thread subjects,
  posts, announcement bodies) — including length limits — before it is stored or shown to others.
- **FR-015:** The system MUST ensure every thread and post belongs to exactly one organization and
  exactly one course, and MUST never let a person read or act on content belonging to another
  organization.
- **FR-016:** The system MUST present a course's threads and a thread's posts in a stable order
  (threads newest-first, posts oldest-first) with a bounded result size. *(Cursor pagination not yet
  implemented — see gaps.)*

> Source-prompt requirements **not** in this slice (inferred deferral): FR-004…FR-007 (private
> inbox / direct messages / unread counts), FR-009 (`AnnouncementPosted` / `DirectMessageSent`
> broadcast events via outbox), FR-011…FR-013 (moderation hide/remove/restore, retention of
> moderated content, abuse reports), FR-014 (author edit/delete), FR-017 (audit on moderation /
> announcement broadcast). These are documented here for traceability but are not built.

## Key entities (plain-language business concepts)

- **Discussion Thread:** a conversation within a single course on a subject; belongs to one course
  and one organization; has an author, a subject (title), a kind (ordinary thread or announcement),
  a creation time, and an ordered set of posts.
- **Post (Reply):** a single contribution to a thread; belongs to one thread and one organization;
  has an author, body content, and a time; ordered by creation time within the thread. The opening
  message of a thread is its first post.
- **Announcement:** an authored broadcast modeled as a thread of kind `announcement`, restricted to
  staff authors; appears in the course discussion area.
- **Participant Access (rule):** derived from course access and role — the owning instructor and org
  admins are staff participants; enrolled learners are member participants; everyone else is refused.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An enrolled learner can open a course's discussions and post a new thread in 3 steps
  or fewer.
- **SC-002:** 0 people without access to a course can read, list, or post in that course's
  discussions across the full test suite.
- **SC-004:** 0 cross-organization reads or actions on any thread or post succeed across the test
  suite.
- **SC-005:** 95% of post and reply actions are saved and shown to the author within 2 seconds under
  normal load.
- **SC-008 (announcement-only):** 100% of announcement posts are refused for non-staff members.

> SC-003, SC-006, SC-007, SC-009 from the source prompt pertain to direct messaging, broadcast-event
> idempotency, inbox unread counts, and inbox/thread scale — out of scope for this slice (inferred).

## Assumptions

- Assumes feature **006** (tenancy & organizations) is delivered (organization scope + tenant
  context).
- Assumes feature **008** (auth, identity & authorization) is delivered (member identity, role, and
  `atLeast` role check used to grant org-admin staff access).
- Assumes feature **011/012** (courses & enrollments) is delivered (the course a thread belongs to,
  course ownership, and the `isEnrolled` access check used for thread visibility).
- Built slice = **course discussion threads + posts + staff announcements**, as a **flat course
  forum**, course- and tenant-scoped, role-gated. **Direct messaging / private inbox (P2),
  moderation + abuse reports (P3), author edit/delete, broadcast outbox events, and audit on
  moderation are NOT implemented in this slice** (inferred from code). The notifications integration
  (021) is therefore not wired from discussions yet.
- Content validation is enforced via input DTO length caps (title ≤ 200, body ≤ 10000); the source's
  plan called for Zod at the boundary — implemented via class-validator DTOs instead (inferred).

**Implements** DISC; **satisfies** Articles XII, XVIII.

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
