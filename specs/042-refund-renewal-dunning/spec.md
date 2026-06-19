# Feature Specification: Refunds, Renewals & Dunning

**Feature ID:** `042-refund-renewal-dunning`
**Status:** Draft
**Inputs:** `speckit-prompts/042-refund-renewal-dunning/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Close the post-purchase money lifecycle so paid learning keeps working after the first payment: let an
organization refund a charge (in full or in part) and have the buyer's access and the tax record follow
automatically; keep active subscriptions running by renewing them on time without a gap in access; when
a payment fails, give the buyer a fair, bounded sequence of retry attempts with clear reminders before
access is withdrawn; and let a buyer or administrator cancel — with the unused portion of a paid period
handled honestly. Every one of these actions runs as a scheduled, retry-safe operation that takes effect
**exactly once**, so a re-run or redelivered message never double-charges, double-refunds, or
double-revokes access.

> **Context (why this slice exists):** feature 029 (billing & payments) delivered plans, subscriptions,
> invoices, and an exactly-once settlement that grants entitlement on first payment — but it **explicitly
> deferred** every "after the first payment" operation: refunds and partial refunds, self-service cancel,
> proration, and the renewal/dunning jobs (029 FR-006, FR-015, FR-019 and the Assumptions note —
> "no proration/partial refunds and no refund operation … no self-service cancel/renewal/dunning job").
> Today a subscription simply lapses when its period ends, and there is no way to give money back. 029
> also left tax unmodeled (FR-018), so a refund has no credit-note counterpart. This slice fills those
> gaps: it consumes 003's transactional outbox, bounded-retry/dead-letter, and missed-tick detection for
> its scheduled jobs; drives buyer-facing dunning/renewal messages through 033's notification pathway;
> keeps every access grant/revoke consistent with the single entitlement decision point that 035 guards
> and 029 fills; and introduces the tax credit-note that 029 deferred, while staying tax-regime-agnostic.

## Clarifications

### Session 2026-06-20

- Q: What tax regime and credit-note numbering/format does a refund's credit note use (carried forward from 029 FR-018)? → A: **Indian GST credit note as the default, configurable regime** — each organization carries a tax profile (regime defaulting to India GST, GSTIN/registration status, place of supply); a refund produces a credit note in a per-organization, gap-free, monotonic numbered series (configurable prefix, financial-year-aware) that reverses exactly the original bill's tax components for the refunded amount, links to the original invoice number, and stays tax-regime-agnostic in the domain so a non-GST regime can be plugged in (India is the market default; GST is a product-defining tax bet).
- Q: How many dunning retries, at what spacing, and how long is the grace window? → A: **3 retries on a 1/3/5-day schedule within a 7-day grace window, all org-configurable** — access continues for a 7-day grace window from first failure; settlement is retried on day 1, day 3, and day 5 after failure (jittered, idempotent per attempt); on day 7 with all retries exhausted the subscription cancels and entitlement is revoked. Attempt count, spacing, and grace length are per-organization settings with these as the shipped defaults.
- Q: What is the default cancellation policy, does a mid-period cancel refund the unused portion by default, and who may issue the refund? → A: **End-of-period cancellation is the default, no automatic mid-period refund, refunds are admin-only with no self-service refund window by default** — cancelling defaults to end-of-period (access runs to period end, no further renewals, no money moves); immediate cancellation with a prorated refund is an explicit opt-in performed by an authorized administrator. A learner may always cancel their own subscription (end-of-period) but may not issue or auto-trigger a refund; a self-service refund window is configurable but off by default (fail-closed on money movement).
- Q: On what basis is an unused paid period prorated? → A: **Whole-calendar-day fraction (unused full days ÷ total days in the period), rounded to the currency's minor unit, never exceeding the period charge** — a deterministic, reproducible day-count rule computed in the organization's timezone; the day of cancellation counts as consumed. This is the single stated rule for FR-010 and is org-configurable only as to whether the cancel day is consumed.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an organization administrator, I want to refund a buyer's charge in full or in part,
  so that I can honor a cancellation, a dispute, or a goodwill decision and have the buyer's access and
  the financial record stay correct and consistent.
  - Acceptance (Given/When/Then):
    - **Given** a settled payment for a buyer, **When** I issue a full refund, **Then** the refunded
      amount is recorded against that payment, a tax credit note for the refunded amount is produced, and
      — for a one-course purchase — the buyer's entitlement to that course is revoked.
    - **Given** a settled payment, **When** I issue a partial refund of a stated amount, **Then** only
      that amount is refunded, a credit note for exactly that amount is produced, and the refunded total
      can never exceed the original charge.
    - **Given** I submit the same refund request more than once (same refund intent), **When** the
      requests are processed, **Then** the buyer is refunded at most once and there is exactly one refund
      record and one credit note.

- **P2:** As a subscribed learner, I want my subscription to renew automatically and on time, so that my
  access continues without a gap and I am not unexpectedly locked out at the end of a period.
  - Acceptance (Given/When/Then):
    - **Given** my subscription is active and its period is about to end, **When** the renewal runs,
      **Then** the next period's bill is raised, settlement is attempted, and on success my subscription
      is extended for one more period with no interruption to my access.
    - **Given** the renewal runs more than once for the same period (a re-run or redelivery), **When** it
      is processed again, **Then** I am billed at most once and my subscription is extended at most once
      for that period.

- **P3:** As a learner whose renewal payment fails, I want a fair, clearly communicated sequence of retry
  attempts before I lose access, so that a temporary payment problem does not immediately cut me off.
  - Acceptance (Given/When/Then):
    - **Given** my renewal (or subscription) payment fails, **When** the failure is recorded, **Then** my
      subscription moves to past-due, my access continues during a defined grace window, and I am notified
      that payment failed and will be retried.
    - **Given** my payment keeps failing, **When** each scheduled retry runs and fails, **Then** I am
      notified at each step, and only after the bounded retry schedule is exhausted is my subscription
      canceled and my entitlement revoked.
    - **Given** any retry succeeds, **When** it settles, **Then** my subscription returns to active, the
      dunning sequence stops, no further retries or dunning messages are sent, and my access is unbroken.

- **P4:** As a learner or an administrator, I want to cancel a subscription and have any unused paid
  portion handled fairly, so that I am not charged for time I will not use and I know exactly when access
  ends.
  - Acceptance (Given/When/Then):
    - **Given** an active subscription, **When** I cancel at end of period, **Then** no further renewals
      occur and access continues until the current period ends, after which entitlement is revoked.
    - **Given** an active subscription and a mid-period cancellation that refunds the unused portion,
      **When** I cancel, **Then** the unused portion is computed by a stated, consistent rule, refunded
      with a matching credit note, and entitlement is revoked at the agreed effective time.

## Functional requirements

- **FR-001:** The system MUST let an authorized administrator refund a settled charge in full or in part,
  recording the refunded amount against the original charge and never allowing the cumulative refunded
  amount to exceed the original charge.
- **FR-002:** The system MUST reconcile each refund with access: a full refund of a one-course purchase
  MUST revoke the buyer's entitlement to that course; a subscription refund MUST reflect on the
  subscription per the cancellation outcome (FR-009); a partial refund that does not end the purchase
  MUST leave access intact unless explicitly canceled.
- **FR-003:** The system MUST produce a tax credit note for every refund, for exactly the refunded amount
  and currency, linked to the original bill, so the financial and tax record stays internally consistent.
  The credit note MUST be issued under the organization's tax profile — **defaulting to the Indian GST
  regime** (registration status / GSTIN and place of supply captured per organization) while keeping the
  tax computation regime-agnostic in the domain so a non-GST regime can be configured. It MUST carry a
  **per-organization, gap-free, monotonically increasing credit-note number** (configurable prefix,
  financial-year-aware), reverse exactly the tax components of the original bill in proportion to the
  refunded amount, and reference the original invoice's number.
- **FR-004:** The system MUST make each refund take effect **exactly once** for a given refund intent, so
  that a repeated or redelivered refund request produces at most one refund and one credit note and never
  returns money twice.
- **FR-005:** The system MUST renew an active subscription on a scheduled basis as its current period
  nears its end — raising the next period's bill, attempting settlement, and on success extending the
  subscription by one period with no gap in entitlement — and MUST bill and extend **at most once** per
  period regardless of how many times the renewal runs.
- **FR-006:** The system MUST, when a subscription payment fails (at renewal or otherwise), move the
  subscription to a past-due state, keep access for a defined grace window, and begin a **bounded retry
  schedule** of further settlement attempts. The shipped default is a **7-day grace window from first
  failure with 3 retries scheduled on day 1, day 3, and day 5** after the failure; if all retries are
  exhausted the subscription is canceled and entitlement revoked at the end of the grace window (day 7).
  The retry count, the inter-attempt spacing, and the grace-window length MUST be per-organization
  configuration with these values as the defaults.
- **FR-007:** The system MUST notify the learner at each meaningful dunning step — payment failed and will
  be retried, a retry failed, and final cancellation — through the platform's notification pathway, in the
  learner's language and timezone.
- **FR-008:** The system MUST stop dunning and return the subscription to active the moment any retry
  succeeds, sending no further retries or dunning messages; and MUST cancel the subscription and revoke
  its entitlement only after the bounded retry schedule is fully exhausted.
- **FR-009:** The system MUST let an authorized buyer or administrator cancel a subscription, supporting
  **end-of-period** cancellation (no further renewals; access until the period ends) and **immediate**
  cancellation with proration of the unused portion. **End-of-period cancellation is the default and moves
  no money**; immediate cancellation with a prorated refund is an explicit, opt-in action restricted to an
  authorized administrator. A learner MUST be able to cancel their own subscription (end-of-period) but
  MUST NOT issue or auto-trigger a refund; a learner self-service refund window MAY be enabled by
  per-organization configuration but is **off by default** (fail-closed on money movement).
- **FR-010:** The system MUST compute any proration of an unused paid period by a single, stated, and
  consistent rule, so the refunded amount for a partial period is predictable and reproducible. The rule is
  the **whole-calendar-day fraction**: refund = period charge × (unused full days ÷ total days in the
  period), computed in the organization's timezone, with the day of cancellation counted as consumed,
  rounded to the currency's minor unit, and never exceeding the original period charge. Whether the cancel
  day is counted as consumed is the only org-configurable parameter of this rule.
- **FR-011:** The system MUST run every money-lifecycle operation (renewal sweep, dunning retry, period
  lapse, scheduled refund reconciliation) as a scheduled job that is **idempotent and safe under retry and
  redelivery**, so a re-run never double-charges, double-refunds, double-revokes, or double-notifies.
- **FR-012:** The system MUST route a job that cannot complete after its retries are exhausted to a
  dead-letter path for operator attention, rather than silently dropping it or retrying forever.
- **FR-013:** The system MUST detect and raise an alarm when a scheduled tick (e.g. a renewal or dunning
  sweep) is missed or runs late beyond tolerance, so that stalled money operations are noticed.
- **FR-014:** The system MUST keep entitlement consistent with the subscription's true state at all times:
  access is live only while a subscription is active (or within its grace window), and is revoked when the
  subscription is canceled, fully refunded, or its period lapses without renewal.
- **FR-015:** The system MUST scope every refund, credit note, renewal, dunning attempt, cancellation, and
  proration to exactly one organization and MUST never read, refund, revoke, or notify across organization
  boundaries.
- **FR-016:** The system MUST record each sensitive money-lifecycle action — refund issued, subscription
  renewed, dunning step taken, subscription canceled, entitlement revoked — as a reviewable, append-only
  administrative event.
- **FR-017:** The system MUST never request, store, or expose raw payment-instrument secrets when
  retrying a charge or issuing a refund; only a provider reference is retained, consistent with how the
  original charge was captured.
- **FR-018:** The system MUST restrict issuing refunds and administering the money lifecycle to authorized
  administrators, while a learner may cancel their own subscription and (if permitted) request their own
  refund within any allowed self-service window.

## Key entities (plain-language business concepts)

- **Refund:** money returned against a prior settled charge — an amount (full or partial), the currency,
  a refund-intent (idempotency) key, an optional provider reference, and a link to the original payment
  and bill; the cumulative refunded amount never exceeds the original charge. At most one refund per
  refund intent within an organization.
- **Credit note:** the tax counterpart of a refund — a record, for exactly the refunded amount and
  currency, linked to the original bill, that keeps the financial/tax trail consistent.
- **Renewal:** the act of carrying a subscription into its next period — the next period's bill, a
  settlement attempt, and (on success) an extended period; happens at most once per period.
- **Dunning sequence:** the bounded series of retry attempts and learner notifications that follows a
  failed subscription payment, ending in either recovery (back to active) or cancellation.
- **Subscription state (extended):** the lifecycle the subscription moves through — active, past-due
  (within grace, dunning in progress), canceled — together with the current-period end that bounds
  entitlement.
- **Proration:** the rule and resulting amount for the unused portion of a paid period when a subscription
  is canceled mid-period and a refund is due.
- **Scheduled money job:** an idempotent, retry-safe tick (renewal sweep, dunning retry, period lapse,
  refund reconciliation) with a dead-letter path for exhausted work and a missed-tick alarm.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A single refund intent results in at most 1 refund and exactly 1 credit note, and the
  cumulative refunded amount never exceeds the original charge, even when the refund request is received
  multiple times (proven by the invariant gate).
- **SC-002:** A full refund of a one-course purchase revokes the buyer's access to that course 100% of the
  time; a partial refund that does not end the purchase leaves access intact 100% of the time.
- **SC-003:** An active subscription whose payment succeeds at renewal is extended for the next period with
  0 gap in access, and is billed and extended at most once per period across the test suite, regardless of
  re-runs or redeliveries.
- **SC-004:** A failed subscription payment triggers the bounded retry schedule with a learner notification
  at every step; access is withdrawn only after all retries are exhausted, and a recovery at any retry
  restores active state and stops all further retries and messages — with 0 dunning messages sent after
  recovery.
- **SC-005:** A canceled subscription performs 0 further renewals; end-of-period cancellation preserves
  access until the period ends, and a mid-period refunding cancellation returns a prorated amount computed
  by the single stated rule and revokes access at the agreed time.
- **SC-006:** Every money-lifecycle job is safe under re-run: 0 double-charges, 0 double-refunds, and 0
  double-revocations occur across the full test suite; work that cannot complete after its retries lands in
  the dead-letter path rather than being lost or retried forever.
- **SC-007:** A missed or overdue scheduled tick raises exactly one alarm so the stall is detectable.
- **SC-008:** 0 refunds, credit notes, renewals, dunning attempts, or revocations are ever read or applied
  across organizations (proven by the invariant gate).
- **SC-009:** 0 raw payment-instrument secrets are ever stored by or retrievable from the platform when a
  charge is retried or a refund is issued; only a provider reference is retained.

## Assumptions

- Assumes feature 029 (billing & payments) is delivered (provides plans, subscriptions, invoices,
  payments, the exactly-once settlement path, and the entitlement decision this slice extends; this slice
  fills 029's deferred refund/proration/cancel and renewal/dunning follow-ups).
- Assumes feature 003 (jobs & events foundation) is delivered (provides the transactional outbox,
  bounded-retry with a dead-letter path, and missed-tick detection that every scheduled money job runs on).
- Assumes feature 033 (notification delivery & producer wiring) is delivered (provides the outbox→
  notification pathway, localized templates, and channels through which dunning and renewal messages reach
  the learner; this slice emits the events and does not re-implement delivery).
- Assumes feature 035 (entitlement guard) is delivered and feature 029 fills its provider — so revokes and
  grants this slice performs flow through the single guarded entitlement decision point with no change at
  enrollment or content-access call sites.
- Assumes features 006 (tenancy), 007 (i18n), and 028 (integrations) provide organization scope,
  locale/timezone and INR-aware formatting, and the verified, replay-safe inbound provider channel through
  which refund/charge outcomes are confirmed.
- The tax credit-note keeps a refund's financial/tax record consistent and now defaults to the **Indian
  GST regime** with a per-organization, gap-free numbered series (see FR-003 and Clarifications), kept
  regime-agnostic in the domain so a non-GST regime can be configured. The **dunning schedule and grace
  window** default to a 7-day grace with 3 retries on day 1/3/5 (FR-006), the **default cancellation
  policy** is end-of-period with admin-only refunds and no self-service refund window by default (FR-009),
  and the **proration basis** is the whole-calendar-day fraction (FR-010) — all per-organization
  configurable with the stated defaults. The MVP can ship full/partial refund and on-time renewal
  independently of these choices.

**Implements** BILLING-LIFECYCLE (extends 029); **satisfies** Articles IV, VII, X, XIII, XIV.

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
