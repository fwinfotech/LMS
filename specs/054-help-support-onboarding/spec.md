# Feature Specification: Help, Support & Onboarding

**Feature ID:** `054-help-support-onboarding`
**Status:** Draft
**Inputs:** `speckit-prompts/054-help-support-onboarding/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Give every person a way to help themselves and to ask for help when they cannot: a searchable,
localized help center with frequently-asked questions, the ability to open a support ticket and follow
it to resolution, an admin queue where support staff triage, assign, and reply to tickets, a quiet
first-run onboarding checklist that guides a new learner to their first lesson, and a lightweight
feedback channel — so that nobody gets stuck without a path forward and operators can see and resolve
what is going wrong.

> **Context (why this slice exists):** the delivered platform (features 000–032 and the follow-ups
> 033–053) has **no self-serve guidance surface at all** — the web experience (030) ships a home,
> catalog, and course player but no help center, support, or onboarding; the admin console (031) ships
> Overview, Reports, Audit, Integrations, Organizations, and Retention but **no support/ticket queue**.
> A signed-in person who hits a wall today has nowhere to look and no one to ask inside the product, and
> a brand-new learner is dropped into an empty home with no first-run guidance. This slice adds the
> missing **help / support / onboarding** capability as a new module, surfaced in 030 (learner help
> center, ticket submission, onboarding checklist) and 031 (admin ticket queue), and reuses the existing
> notification surface (021, activated by 033) to keep people informed of ticket updates and the user
> directory (010) for requester/agent identities.

## Clarifications

### Session 2026-06-20

- Q: Are the help center and FAQ readable by signed-out visitors, or only by signed-in members of an organization? → A: **Signed-in members of an organization only** at launch — help content is tenant-scoped and resolved against the viewer's organization, so an anonymous reader has no tenant to scope to; a public/marketing help surface is out of scope for this slice (fail-closed default; avoids leaking tenant-authored content to the open internet).
- Q: Can a requester attach a file to a ticket at launch, or is the first release text-only? → A: **Text-only at launch** — tickets and replies carry text only; file attachments are explicitly deferred so the first release avoids the malware-scanning, storage-quota, and PII-in-uploads surface that attachments require (fail-closed for unscanned learner uploads, incl. minors).
- Q: Are onboarding checklist steps a fixed platform default, or configurable per organization? → A: **Fixed platform default set of first-run steps at launch, with per-organization configurability deferred** — every organization sees the same small ordered step set, each step derived from already-recorded learner actions; per-org customization is a documented future extension (single sensible default, not presumptuous, keeps derivation logic uniform).
- Q: Does feedback flow into the same ticket queue as a special category, or a separate read-only feedback list — and is a first-response/SLA target tracked at launch? → A: **Separate read-only feedback list, distinct from the ticket queue; no SLA/first-response target tracked at launch** — feedback is recorded for team review without an assignee/lifecycle, keeping it from cluttering the actionable ticket queue, and SLA tracking is deferred as a future extension (feedback is fire-and-forget; SLA is a measurable target better added once volume data exists).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As any signed-in person who is stuck, I want to find an answer in a searchable help
  center and frequently-asked-questions list, and — if that is not enough — open a support ticket and
  follow it until it is resolved, so that I am never left without a path forward.
  - Acceptance (Given/When/Then):
    - **Given** published help articles exist for my organization, **When** I search the help center by a
      term, **Then** I see only published articles matching that term in my chosen language, and a clear
      empty state when none match.
    - **Given** I cannot find an answer, **When** I open a support ticket with a subject, description, and
      category, **Then** the ticket is recorded for me with an initial status and I can see it in my list
      of tickets.
    - **Given** a ticket I opened, **When** support replies or its status changes, **Then** I see the
      reply on the ticket thread and the current status, and I can reply back.
    - **Given** I view my tickets, **When** I list them, **Then** I only ever see tickets I opened within
      my own organization, never anyone else's.

- **P2:** As a support agent or admin, I want a queue of my organization's tickets that I can filter,
  assign, change status on, and reply to, so that incoming problems get triaged and resolved without
  falling through the cracks.
  - Acceptance (Given/When/Then):
    - **Given** open tickets in my organization, **When** I open the support queue, **Then** I see them
      scoped to my organization with their requester, subject, category, status, and assignee, and I can
      filter by status, category, and assignee.
    - **Given** a ticket in the queue, **When** I assign it to an agent and change its status, **Then** the
      assignment and new status are recorded and visible to the requester and other agents.
    - **Given** a ticket, **When** I post a reply, **Then** the reply is added to the thread and the
      requester is informed of the update.
    - **Given** I lack a support/admin role, **When** I try to open the queue, **Then** I am refused and
      shown no other person's tickets.

- **P3:** As a brand-new learner, I want a short, contextual onboarding checklist that shows me the first
  things to do and quietly checks them off as I do them, and a way to send feedback, so that I get
  oriented quickly and can tell the team what I think.
  - Acceptance (Given/When/Then):
    - **Given** I am a new learner, **When** I open my home, **Then** I see a small onboarding checklist of
      first-run steps with my progress through them, and I can dismiss it once it is complete.
    - **Given** I complete an underlying step (e.g. enrolling in a course or opening my first lesson),
      **When** I return, **Then** that step shows as done without my having to mark it manually.
    - **Given** I want to share a suggestion or complaint, **When** I send feedback, **Then** it is
      recorded for the team to review.

## Functional requirements

- **FR-001:** The system MUST let staff author help-center articles organized into categories, each with a
  title and body, and MUST present readers only the published version of an article; drafts and
  unpublished edits MUST NOT be visible to readers.
- **FR-002:** The system MUST let a reader search the help center by keyword and browse by category, and
  MUST return only articles the reader is permitted to see within their own organization, presenting a
  clear empty state when nothing matches.
- **FR-003:** The system MUST present help-center articles and frequently-asked-questions in the reader's
  chosen language (English and Hindi), falling back to the platform primary language where a localized
  version is absent.
- **FR-004:** The system MUST present a curated, ordered frequently-asked-questions list of common
  question/answer pairs surfaced prominently to readers.
- **FR-005:** The system MUST let any signed-in person open a support ticket with a subject, a
  description, and a category, recording it with an initial status and the time it was opened, owned by
  the person who opened it within their organization.
- **FR-006:** The system MUST let the person who opened a ticket view their own tickets with current
  status, read the full reply thread, and add a reply, and MUST never let a person see or reply to a
  ticket they did not open unless they are a support agent or admin for that organization.
- **FR-007:** The system MUST present support agents and admins a queue of their organization's tickets
  showing requester, subject, category, status, and assignee, filterable by status, category, and
  assignee, and MUST scope the queue strictly to the viewer's own organization.
- **FR-008:** The system MUST let a support agent or admin assign a ticket to an agent, change its status
  through a defined lifecycle (new, open, pending, resolved, closed), and post replies to the requester,
  recording who made each change and when.
- **FR-009:** The system MUST keep a ticket's status transitions sensible (e.g. a closed ticket is not
  silently re-opened by an unrelated action) and MUST keep the reply thread in chronological order.
- **FR-010:** The system MUST notify the affected person through the platform's existing notification
  surface when their ticket receives a reply, is assigned, or changes status, so they do not have to keep
  checking.
- **FR-011:** The system MUST present a new learner a contextual onboarding checklist of a small set of
  first-run steps, show their progress through it, automatically mark a step done when its underlying
  action occurs, and let the learner dismiss the checklist once it is complete.
- **FR-012:** The system MUST provide a feedback channel, distinct from a support ticket, through which any
  signed-in person can send a suggestion, praise, or complaint, recorded for the team to review in a
  read-only feedback list with no assignee, status lifecycle, or SLA target.
- **FR-013:** The system MUST treat ticket submission and feedback as resource-scoped actions a person may
  repeat without creating duplicates from an accidental repeat action, and MUST guard the public-facing
  submission paths against abuse.
- **FR-014:** The system MUST record sensitive support actions (assignment, status change, reply by staff,
  article publish/unpublish) in a tamper-evident way for later review, without exposing personal data
  beyond the viewer's entitlement.
- **FR-015:** The system MUST restrict the help center and frequently-asked-questions to signed-in members
  of an organization, resolving content against the viewer's organization; signed-out/anonymous visitors
  MUST NOT be able to read tenant-authored help content (a public/marketing help surface is out of scope
  for this slice).
- **FR-016:** The system MUST accept support tickets and replies as text-only at launch; file attachments
  on tickets and replies are explicitly out of scope for this release (deferred until upload scanning,
  storage quotas, and attachment-level access scoping are in place).
- **FR-017:** The system MUST present every organization the same fixed, platform-default set of ordered
  first-run onboarding steps at launch; per-organization customization of the step set is a documented
  future extension and is not configurable in this release.
- **FR-018:** The system MUST record feedback as a separate, read-only feedback list distinct from the
  support ticket queue — feedback items carry no assignee and no status lifecycle and never appear in the
  ticket queue — and MUST NOT track a first-response or resolution SLA target at launch (SLA tracking is a
  documented future extension).

## Key entities (plain-language business concepts)

- **Help article:** an authored piece of guidance belonging to one organization, in a category, with a
  title and body, a published/unpublished state, and one or more language versions; only the published
  version is shown to readers.
- **Help category:** a named grouping that organizes help articles for browsing.
- **FAQ entry:** an ordered question/answer pair surfaced prominently to readers; may be drawn from or
  distinct from full help articles.
- **Support ticket:** a request for help raised by one person within one organization, with a subject,
  description, category, current status (new, open, pending, resolved, closed), an optional assigned
  agent, the time opened, and a thread of replies.
- **Ticket reply:** a single message on a ticket's thread, authored by the requester or a support agent,
  with its author and time, in chronological order.
- **Onboarding checklist:** the set of first-run steps shown to a new learner, each with a done/not-done
  state derived from the learner's actual actions, and an overall dismissed state.
- **Feedback item:** a suggestion, praise, or complaint submitted by a person, recorded for team review in
  a read-only list, distinct from a support ticket — it carries no assignee, no status lifecycle, and no
  SLA target.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A person searching the help center finds and opens a matching published article in 2 actions
  or fewer, and sees a clear empty state when nothing matches 100% of the time.
- **SC-002:** A stuck person can open a support ticket and see it in their own ticket list within the same
  visit, in no more than 3 steps from the help surface.
- **SC-003:** 0 instances across the test suite of a person seeing, replying to, or being assigned another
  person's ticket, or any other organization's tickets, articles, or feedback.
- **SC-004:** When a ticket is replied to, assigned, or changes status, the affected person is informed
  100% of the time without having to re-open the ticket to discover it.
- **SC-005:** A support agent can move a ticket from received to resolved — filter, assign, reply, and
  change status — entirely within the queue, with every change attributed to who made it and when.
- **SC-006:** A new learner's onboarding checklist reflects a completed first-run step automatically within
  one return visit, with no manual marking required, and can be dismissed in 1 action once complete.
- **SC-007:** Readers see help articles and FAQ in their chosen language 100% of the time when a localized
  version exists, and a consistent fallback otherwise.
- **SC-008:** Every staff support action that changes a ticket or publishes an article is recoverable as a
  tamper-evident record, with 0 personal data shown beyond the viewer's entitlement.

## Assumptions

- Assumes feature 010 (users / identity) is delivered (provides requester and agent identities, their
  roles, and the organization scope every ticket, article, checklist, and feedback item is isolated to).
- Assumes feature 021 (notifications) is delivered and feature 033 (notification delivery & producer
  wiring) activates it (provides the in-app notification surface — and, via 033, email/push — that
  ticket-update notifications are raised through; this feature is a producer that calls that surface and
  owns no delivery mechanics of its own).
- Assumes feature 030 (web experience) provides the learner shell this feature surfaces the help center,
  ticket submission, ticket thread, and onboarding checklist within; and feature 031 (admin experience)
  provides the admin console this feature adds the support ticket queue to. This feature contributes new
  business behavior (articles, tickets, queue, onboarding, feedback) consumed by those presentation
  layers.
- Assumes feature 007/i18n provides language/region/timezone resolution for localized articles and FAQ.
- Assumes feature 025 (audit logging) is delivered (the tamper-evident record support actions are written
  to). Onboarding step completion is derived from already-recorded actions (e.g. enrollment 015, lesson
  progress 016) rather than re-implemented here.
- Resolved in the clarify pass (see Clarifications): help center and FAQ are signed-in-members-only (no
  public surface), tickets and replies are text-only at launch (no attachments), onboarding steps are a
  fixed platform default (per-org configurability deferred), and feedback is a separate read-only list
  distinct from the ticket queue with no SLA target at launch.

**Implements** SUPPORT; **satisfies** Articles IV, V, X, XV, XVI (and honors II/IX audit and VII/XIV for
the notification handoff).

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
