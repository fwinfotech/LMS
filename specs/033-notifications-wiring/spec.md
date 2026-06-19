# Feature Specification: Notification Delivery & Producer Wiring

**Feature ID:** `033-notifications-wiring`
**Status:** Draft
**Inputs:** `speckit-prompts/033-notifications-wiring/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Activate the platform's dormant notification pathway: connect the domain events the system already
emits — enrollment, grade available, certificate issued, deadline approaching, announcement, badge
awarded — to the existing in-app notification surface through the event outbox, and broaden delivery
beyond in-app to **email** and **device push** with per-recipient, per-category, per-channel
preferences. The outcome: learners actually receive the moments that matter instead of having to keep
checking the app, and the calendar's deadlines finally remind people ahead of time.

> **Context (why this slice exists):** feature 021 shipped the in-app notification center and a single
> in-process delivery surface, but **no producer calls it**, so it is functionally inert; email/push
> channels, preferences, localized templates, delivery tracking, suppression, deliverability feedback,
> the outbox→notification subscriber, and calendar reminders were all documented as follow-ups
> (021 FR-008..FR-014; 023 reminders; 032 push). This slice delivers those follow-ups.

## Clarifications

### Session 2026-06-20

- Q: Default lead time for deadline-approaching reminders? → A: **Two reminders — 24 hours and 1 hour
  before the due date** (fixed defaults; per-user/per-org override of lead times is out of scope this
  release).
- Q: Which notification categories are *required* (always delivered, learner cannot mute)? → A:
  **Security & account, certificates & grades, enrollment & deadlines, and announcements are all
  required/always-on.** Remaining engagement categories (e.g. badge awards, discussion/social activity,
  promotional) are optional and mutable.
- Q: Announcement audience targeting at launch? → A: An announcement targets either a **whole
  organization** or a **specific course's enrolled learners**; finer cohort/segment targeting is out of
  scope this release.
- Q: Email/push provider(s)? → A: **Deferred to `plan.md`** as a technical adapter choice; this spec
  stays provider-agnostic.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want the platform's own events to notify me automatically — without any
  feature manually raising a notification — so that being enrolled, graded, certified, or facing a
  deadline reaches me reliably.
  - Acceptance (Given/When/Then):
    - **Given** an event about me occurs (I am enrolled, a grade becomes available, a certificate is
      issued, a deadline approaches, an announcement targets me, or a badge is awarded), **When** that
      event is published to the outbox, **Then** a notification is created for me exactly once, off the
      request path, and appears in my in-app center.
    - **Given** the same event is redelivered or retried, **When** it is processed again, **Then** no
      second notification is created for me for that event.

- **P2:** As a learner, I want important notifications delivered by email (and, on a registered device,
  push), in my language and timezone, so that I am reached even when I am not in the app.
  - Acceptance (Given/When/Then):
    - **Given** a notification in a category I have not muted, **When** it is created, **Then** it is
      delivered to my verified email (and to my device if push is enabled), rendered from a localized
      template in my language and timezone.
    - **Given** a transient delivery failure, **When** delivery is attempted, **Then** it is retried a
      bounded number of times and the per-channel delivery status is recorded; a permanent failure is
      surfaced for operability and never blocks the in-app notification.

- **P3:** As any user, I want to control which categories notify me and on which channels — with
  required service messages always on — so that I receive only what is useful.
  - Acceptance (Given/When/Then):
    - **Given** I mute an optional category on a channel, **When** an event in that category occurs,
      **Then** I receive no notification on that channel, while required service categories are always
      delivered regardless of preference.

- **P4 (operator):** As a platform operator, I want undeliverable or complained-about addresses
  suppressed and provider deliverability feedback ingested, so that repeated failures do not harm reach
  or sender reputation.
  - Acceptance: a hard bounce or complaint adds the address to a suppression list; suppressed addresses
    are never delivered to; bounce/complaint callbacks update delivery status.

## Functional requirements

- **FR-001:** The system MUST subscribe to the event outbox as the **single owner** that turns domain
  events into notifications, off the request path, processing each event idempotently so a given event
  produces at most one notification per recipient.
- **FR-002:** The system MUST turn at least these events into notifications for the right recipients:
  learner enrolled, grade available, certificate issued, deadline approaching, announcement posted,
  and badge awarded.
- **FR-003:** The system MUST deliver notifications through **email** and **device push** in addition to
  in-app, treating each channel independently; in-app creation MUST never be blocked by an external
  channel's outcome.
- **FR-004:** The system MUST honor per-recipient, per-category, per-channel **preferences**, and MUST
  distinguish required service categories from optional categories. The **required** (always-delivered,
  non-mutable) categories are: security & account, certificates & grades, enrollment & deadlines, and
  announcements. All other engagement categories (e.g. badge awards, discussion/social activity,
  promotional) are **optional** and mutable per channel.
- **FR-005:** The system MUST render each notification from a **localized template** in the recipient's
  language and timezone, formatting dates/times and any amounts per locale.
- **FR-006:** The system MUST record a per-channel **delivery status** (queued, sent, delivered, failed,
  suppressed) and retry transient failures a bounded number of times; permanent failures are observable.
- **FR-007:** The system MUST maintain a **suppression list** of hard-failed or complained-about contact
  addresses, never deliver to a suppressed address, and ingest provider deliverability feedback
  (bounce/complaint) to update status and suppression.
- **FR-008:** The system MUST gate delivery on a contact channel where the recipient's consent for that
  channel is required and absent, never delivering on a channel that lacks the required consent.
- **FR-009:** The system MUST schedule **deadline-approaching reminders** from due dates at default
  lead times of **24 hours and 1 hour before** the due date, delivered on the recipient's chosen
  channels and honoring preferences (the enrollment & deadlines category is required, so deadline
  reminders are always delivered on at least one channel). Per-user/per-org override of lead times is
  out of scope this release.
- **FR-010:** The system MUST be safe under retry and redelivery end-to-end: re-processing an event,
  re-running a reminder tick, or re-attempting delivery MUST NOT double-notify a recipient.
- **FR-011:** The system MUST never deliver a notification across organization or recipient boundaries;
  every notification, preference, delivery attempt, and suppression entry belongs to exactly one
  organization and one recipient.

## Key entities (plain-language business concepts)

- **Channel:** a means of reaching a recipient — in-app, email, or device push — each delivered and
  tracked independently.
- **Notification Preference:** a recipient's choice, per category and per channel, of whether to be
  notified; required categories are not mutable.
- **Notification Template:** the localized title/body pattern used to render a notification for a
  category in the recipient's language and timezone.
- **Delivery Attempt:** a record of trying to deliver one notification on one channel, with a status
  and bounded retry.
- **Suppression Entry:** a contact address that must not be delivered to, created from a hard bounce or
  complaint.
- **Reminder Schedule:** a future-dated trigger derived from a due date that, when it fires, raises a
  deadline-approaching notification.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 100% of in-scope events (enrolled, grade, certificate, deadline, announcement, badge)
  produce exactly one notification per intended recipient across the test suite, and 0 duplicate
  notifications occur under event redelivery or retry.
- **SC-002:** A deadline-approaching reminder fires within its intended lead time in at least 95% of
  cases, and never fires twice for the same recipient and due date.
- **SC-003:** Muting an optional category on a channel suppresses 100% of that category's deliveries on
  that channel, while required service categories are delivered 100% of the time.
- **SC-004:** 0 deliveries are made to a suppressed address, and 0 deliveries are made on a channel
  lacking the required consent, across the full test suite.
- **SC-005:** 0 cross-recipient and 0 cross-organization deliveries succeed across the full test suite.

## Assumptions

- Assumes feature 021 (notifications) is delivered (provides the in-app center and the single delivery
  surface this slice now drives from the outbox and extends with channels/preferences/templates).
- Assumes feature 003 (jobs & events foundation) is delivered (provides the transactional outbox and
  durable, retry-safe job execution this subscriber and the reminder ticks run on).
- Assumes features 007 (i18n) and 009 (consent) are delivered (provide locale/timezone for templates and
  the consent that gates contact-channel delivery).
- Assumes feature 028 (integrations) supplies provider deliverability feedback (bounce/complaint) and
  the email/push provider adapters; assumes feature 032 (mobile) registers device push tokens.
- Assumes the producing features — 015 (enrollment), 019 (grading), 020 (certificates), 022/announcements,
  023 (calendar due dates), 024 (gamification) — emit their domain events to the outbox; this slice
  subscribes and does not change their business logic.
- Announcement audience targeting (021 FR-014) is resolved to whole-organization or a specific course's
  enrolled learners (see Clarifications); reminder lead times are fixed at 24h + 1h (FR-009); exact
  email/push provider(s) are a `plan.md` adapter choice and intentionally not fixed here.

**Implements** NOTIF (extends 021); **satisfies** Articles VI, VII, X, XIII, XIV, XV.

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
