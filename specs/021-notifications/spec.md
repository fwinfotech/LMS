# Feature Specification: Notifications

**Feature ID:** `021-notifications`
**Status:** Implemented
**Inputs:** `speckit-prompts/021-notifications/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Keep people informed about the moments that matter in their learning — being enrolled, an approaching
deadline, a grade becoming available, a certificate being issued, or an announcement — through timely
notifications surfaced in an in-app notification center, so that nobody misses an important event.

> **Scope note (as built):** the delivered slice is the **in-app notification center** and a single
> in-process delivery surface that any feature calls to raise a notification for a recipient. The
> broader multi-channel vision in `specify.md` (email/push channels, per-channel preferences,
> localized templates, delivery-attempt tracking with bounded retry, a suppression list,
> provider deliverability callbacks, admin-authored announcements, and an outbox→notification
> subscriber as the sole event owner) is **documented as follow-ups (inferred)** — see Assumptions
> and the requirements marked *(follow-up)* below.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want to be notified in-app when something important happens to me
  (I am enrolled, a deadline is near, a grade is ready, a certificate is issued, or an announcement
  is posted), so that I can act on it without constantly checking the platform.
  - Acceptance (Given/When/Then):
    - **Given** an important learning event occurs about me, **When** another part of the platform
      raises a notification for me, **Then** a notification is created for me and appears in my
      in-app notification center.
    - **Given** I open the notification center, **When** I view my notifications, **Then** I see each
      one with a clear title, summary, type, and time, and the unread count reflects what I have not
      yet seen.
    - **Given** I view someone else's data, **When** I list notifications, **Then** I only ever see my
      own notifications within my own organization.

- **P2:** As a learner, I want to clear notifications I have seen, so that the unread count reflects
  reality and I can stay on top of what is new.
  - Acceptance (Given/When/Then):
    - **Given** an unread notification, **When** I mark it read, **Then** it becomes read and the
      unread count drops by one.
    - **Given** several unread notifications, **When** I mark all read, **Then** the unread count
      becomes zero in a single action.

- **P3 (follow-up — inferred):** As any user, I want to control which events notify me and through which
  channels, and as a platform operator I want delivery tracked and undeliverable addresses suppressed,
  so that I receive only what is useful and repeated failures do not harm reach.
  - Acceptance: per-event-type/per-channel preferences honored; required vs optional categories
    distinguished; delivery status recorded per channel with bounded retry; hard-failed/complained
    addresses suppressed. **Not delivered in this slice.**

## Functional requirements

- **FR-001:** The system MUST let any part of the platform raise an in-app notification for a recipient
  through a single shared delivery surface, so that notification creation is owned in one place.
- **FR-002:** The system MUST present each person an in-app notification center listing their
  notifications with a title, summary, type, and timestamp, in most-recent-first order.
- **FR-003:** The system MUST maintain an accurate unread count for each person.
- **FR-004:** The system MUST let each person mark a single notification read, and MUST reflect that
  immediately in the unread count.
- **FR-005:** The system MUST let each person mark all of their notifications read in a single action,
  and MUST reflect that immediately in the unread count.
- **FR-006:** The system MUST ensure each notification belongs to exactly one organization and one
  recipient, and MUST never let a person see another person's notifications or another organization's
  notifications.
- **FR-007:** Marking a notification read MUST only affect notifications owned by the acting person
  within their own organization, and MUST be idempotent (re-marking an already-read notification has no
  further effect).
- **FR-008 (follow-up — inferred):** The system SHOULD support delivery through additional channels —
  email and device alert (push) — treating each channel independently. *Not delivered in this slice;
  in-app is the only channel today.*
- **FR-009 (follow-up — inferred):** The system SHOULD let each person set per-event-type, per-channel
  preferences and distinguish required service notifications from optional categories. *Not delivered.*
- **FR-010 (follow-up — inferred):** The system SHOULD render each notification in the recipient's
  chosen language and timezone using a localized template. *Not delivered; titles/bodies are supplied
  verbatim by the caller today.*
- **FR-011 (follow-up — inferred):** The system SHOULD record a per-channel delivery status (queued,
  sent, delivered, failed, suppressed) with bounded retry on transient failure. *Not delivered.*
- **FR-012 (follow-up — inferred):** The system SHOULD maintain a suppression list of hard-failed or
  complained-about addresses and ingest provider deliverability feedback. *Not delivered.*
- **FR-013 (follow-up — inferred):** The system SHOULD subscribe to the outbox as the sole owner that
  turns domain events (enrolled, grade ready, certificate issued, deadline near, course published)
  into notifications, off the request path, idempotently per recipient. *Not delivered; producers do
  not yet call the delivery surface.*
- **FR-014 (follow-up — inferred):** The system SHOULD let an authorized admin or instructor compose an
  announcement to a defined audience, becoming a notification for each targeted recipient.
  *Not delivered.* [NEEDS CLARIFICATION: announcement audience targeting at launch.]

## Key entities (plain-language business concepts)

- **Notification:** a single in-app message intended for one recipient within one organization, with a
  type, a title, a summary body, optional structured data, a created time, and a read/unread state.
- **Notification type (value):** the category of triggering event the message represents (e.g.
  `enrolled`, `grade`, `certificate`, `deadline`, `announcement`) — a free-form string today.
- *(follow-up — inferred)* **Delivery Attempt**, **Channel**, **Notification Preference**,
  **Notification Template**, **Suppression Entry**, **Announcement** — described in `specify.md`;
  not modeled in this slice.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A notification raised for a recipient appears in that recipient's notification center
  100% of the time (across the test suite), and never in any other recipient's or organization's center.
- **SC-002:** The unread count matches the actual number of unread notifications 100% of the time, and a
  person can clear all unread notifications in no more than 1 action.
- **SC-003:** Marking a notification read reduces the unread count by exactly one; re-marking an
  already-read notification leaves the count unchanged.
- **SC-004:** 0 cross-recipient and 0 cross-organization notification accesses succeed across the full
  test suite.
- *(follow-up — inferred)* **SC-005..SC-009** from `specify.md` (timeliness, per-event dedup, locale,
  preference honoring, suppression, bounded retry) apply once the multi-channel/outbox slice ships.

## Assumptions

- Assumes feature 006 (tenancy & organizations) is delivered (provides the organization scope every
  notification is isolated to) and feature 008 (auth) is delivered (provides the authenticated
  recipient/principal and ownership scoping).
- Assumes feature 003 (jobs & events foundation) is delivered (the outbox/event stream this feature
  would subscribe to as the sole event-to-notification owner — **wired as a follow-up**, not consumed
  in this slice).
- Assumes features 007 (i18n), 009 (consent), and 028 (integrations/deliverability feedback) provide
  locale/timezone, consent-gating of contact channels, and bounce/complaint feedback respectively —
  **all relevant only to the follow-up multi-channel slice**.
- The single in-process delivery surface is exported for producing features to call; **no producer
  invokes it yet (inferred)**, so notification volume is effectively zero until producers are wired —
  a documented follow-up.
- Open questions deferred to the follow-up: deliverability-feedback providers and announcement
  audience targeting, both flagged [NEEDS CLARIFICATION] in `specify.md`.

**Implements** NOTIF; **satisfies** Articles IV, V, VII, X, XIII, XIV, XV (the last three partially —
multi-channel/outbox/localized-template aspects are follow-ups).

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
