# Feature Specification: Billing & Payments

**Feature ID:** `029-billing-payments`
**Status:** Implemented
**Inputs:** `speckit-prompts/029-billing-payments/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Organizations and learners pay for access — by subscribing to a plan or purchasing an individual course
— so that paid learning can be sold, access to paid content is granted only to those who have paid, and
every charge and invoice is recorded accurately. This feature owns plans, subscriptions, invoices, and
payments; it decides who is entitled to which paid content (filling the access-entitlement decision that
enrollment/access already consults); and it makes every money operation take effect **exactly once**, so
a retried purchase or a re-delivered provider message never double-charges.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner (or an organization administrator paying on behalf of learners), I want to
  pay for a plan or a course and immediately gain access to the paid content, so that I can start learning
  right after a successful payment.
  - Acceptance (Given/When/Then):
    - Given an available plan or purchasable course in my organization and my intent to buy it, When I
      complete a successful payment, Then a paid record is created, an invoice marked paid is produced, my
      entitlement to the corresponding content is established, and I gain access to that content.
    - Given a payment attempt that the provider declines or that fails, When the failure is recorded, Then
      no entitlement is granted, no access is opened, and I am told the payment did not succeed.
    - Given I retry the same purchase because I am unsure it went through (the same buying intent submitted
      more than once), When the retries are processed, Then I am charged at most once and end with exactly
      one paid record and one entitlement.

- **P2:** As an organization administrator, I want to manage what my organization sells and pays for —
  define a course price or a subscription plan, see current plans, and let buyers check out — so that I
  can control paid offerings and keep accurate financial records.
  - Acceptance (Given/When/Then):
    - Given I am an authorized administrator, When I set a price on a course or create a subscription plan,
      Then the offering becomes purchasable, scoped only to my organization.
    - Given a buyer with an active subscription whose plan covers a course, When the access decision is
      made for that course, Then access is granted for as long as the subscription is active and its period
      has not lapsed. (inferred: a self-service cancel endpoint and an invoice/payment history listing are
      not in the current build — see Assumptions.)

- **P3:** As the platform, I want money operations to be exactly-once and access decisions to follow
  entitlements, so that the two records never silently diverge and paid content is correctly gated
  everywhere.
  - Acceptance (Given/When/Then):
    - Given a settlement (a payment) for an invoice, When it is applied (including if the same settlement
      request is delivered more than once with the same buying-intent key), Then exactly one payment is
      recorded, the invoice flips to paid at most once, and any subscription is activated at most once —
      no double-charge.
    - Given a learner requests access to paid content, When the access decision is made, Then access is
      granted only if a current valid entitlement covers that content (a paid course invoice or an active,
      unexpired subscription whose plan covers it), and refused otherwise.
    - Given a settlement whose amount does not match the invoice, When it is attempted, Then it is rejected
      and no payment is recorded.

## Functional requirements

- **FR-001:** The system MUST let an authorized person buy a plan or a purchasable course, and on a
  successful payment MUST establish the corresponding entitlement and grant access to the paid content.
- **FR-002:** The system MUST be the authority that decides whether a given person is entitled to given
  paid content, and other parts of the platform (enrollment/access, 015) MUST rely on this decision to
  gate paid content rather than deciding for themselves. Resolved: billing registers an entitlement
  resolver at startup into the 008 registry the 015 paywall consults; un-priced courses stay default-allow.
- **FR-003:** The system MUST ensure each money operation takes effect exactly once, so that repeated
  settlement requests never cause a double charge or a duplicate entitlement. Resolved: a unique
  `(organization, buying-intent key)` constraint makes a payment settle at most once.
- **FR-004:** The system MUST treat repeated identical purchase/settlement requests as safe, producing at
  most one charge and one paid record for a single buying intent regardless of how many times the request
  is received (a retry returns the existing payment, flagged as a duplicate, without re-charging).
- **FR-005:** The system MUST record, for every purchase, an invoice that itemizes what was bought (a
  course or a subscription period), the amount, and the currency, and its open/paid/void status.
- **FR-006:** The system MUST manage subscriptions through their life — start on the first settlement of a
  subscription invoice, run for one billing period, and lapse when the period ends — and MUST keep each
  subscription's entitlement consistent with its current state. (inferred: explicit renewal, cancel, and
  a past-due/dunning transition are modeled as states but a renewal/dunning job and a cancel operation are
  deferred in the current build — see Assumptions.)
- **FR-007:** The system MUST suspend the entitlement tied to a subscription when it is no longer active or
  its period has lapsed, and grant it again only while the subscription is active and unexpired.
- **FR-008:** The system MUST accept the payment provider's reports of settlements through the verified,
  replay-safe, idempotent inbound channel (028) and apply each exactly once. Resolved: the provider path
  calls the same exactly-once settlement, so a re-delivered webhook never double-charges. (inferred: a
  dedicated billing webhook adapter is not wired in the current build — the inbound channel 028 is in
  place; see Assumptions.)
- **FR-010:** The system MUST refuse access to paid content when no current valid entitlement covers it,
  and MUST grant access when one does.
- **FR-011:** The system MUST let an authorized person view, for their organization only, the available
  plans. (inferred: a paginated invoice/payment history listing and a current-subscription view are
  deferred in the current build — see Assumptions.)
- **FR-012:** The system MUST scope every plan offering, product price, subscription, invoice, payment, and
  entitlement to exactly one organization and MUST never read or modify another organization's billing
  data (a subscription in another organization never grants entitlement here).
- **FR-013:** The system MUST express all monetary amounts in a stated currency, defaulting to the
  platform's primary-market currency (INR), with locale-correct presentation supplied by 007.
- **FR-014:** The system MUST restrict defining products/plans (and administering billing) to authorized
  administrators, while a learner may check out and settle their own purchases.
- **FR-015:** The system MUST record sensitive billing actions (a settled payment) as a reviewable,
  append-only administrative event. (inferred: refund/cancel/plan-change audit lines are listed in the
  prompt but only settlement is audited in the current build — see Assumptions.)
- **FR-016:** The system MUST NOT request, store, or expose raw payment-instrument secrets; capture of
  payment details is delegated to the payment provider, and only a provider reference is retained.
- **FR-017:** The system MUST verify that a settlement's amount matches the invoice before recording a
  payment, rejecting a mismatch with no charge (amount-integrity).
- **FR-018:** The system SHOULD apply applicable tax to purchases and reflect it on invoices.
  [NEEDS CLARIFICATION: tax regime] (inferred: tax is not modeled in the current build — deferred; amounts
  are tax-inclusive at the recorded price.)
- **FR-019:** The system MUST define the plan model on offer: per-individual-course pricing (a product
  price on a course) and a recurring subscription plan that covers all courses or an explicit set of
  courses. (inferred: per-occupied-seat pricing and proration/partial refunds are deferred — see
  Assumptions.)

## Key entities (plain-language business concepts)

- **Product (course price):** the per-course paid offering — a price and currency attached to one course,
  active or not; one per `(organization, course)`. Absent or inactive → the course is free (open access).
- **Plan:** a recurring subscription offering — a name, price, currency, billing interval (month/year), and
  the courses it covers (all, or an explicit set); belongs to exactly one organization.
- **Subscription:** an account's agreement to a plan — a status (`active`, `canceled`, `past_due`) and a
  current-period end; entitlement is live while `active` and the period has not lapsed; belongs to one
  organization.
- **Invoice:** the bill for a purchase — its kind (`course` or `subscription`), the referenced course or
  plan, amount, currency, and status (`open`, `paid`, `void`); belongs to one organization and one buyer.
  A paid `course` invoice grants entitlement to that course.
- **Payment:** a single settlement against an invoice — amount, currency, outcome (`succeeded`/`failed`), a
  buying-intent (idempotency) key, and an optional provider reference; belongs to one organization. At most
  one payment per `(organization, buying-intent key)`.
- **Entitlement (decision):** the current right of an account to access a course's paid content, derived
  live from a paid course invoice or an active unexpired subscription; the reusable access decision other
  features consult, registered into the platform's entitlement registry.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A buyer can complete a successful purchase and reach the paid content it unlocks in 4 steps
  or fewer (price set → checkout → settle → access opens).
- **SC-002:** A single buying intent results in at most 1 charge and exactly 1 entitlement, even when the
  settlement request is received multiple times in quick succession (proven by the invariant gate).
- **SC-003:** 0 charges are ever applied more than once for a single buying intent; a retried settlement
  returns the existing payment flagged as a duplicate and leaves the invoice paid exactly once.
- **SC-004:** 100% of access requests to paid content are granted only when a current valid entitlement
  covers them (paid course invoice or active unexpired subscription) and refused otherwise.
- **SC-005:** 0 billing records (plans, products, subscriptions, invoices, payments, entitlements) are ever
  read or modified across organizations; a subscription in organization B never grants access in
  organization A (proven by the invariant gate).
- **SC-006:** A successful settlement establishes the corresponding entitlement and opens access to the
  paid content immediately on commit (access check returns true once the payment is settled).
- **SC-007:** An expired subscription period grants 0 access; access resumes only on a fresh active,
  unexpired subscription.
- **SC-009:** 100% of attempts to define products or plans by someone without administrator authority are
  refused.
- **SC-010:** 0 raw payment-instrument secrets are ever stored by or retrievable from the platform; only a
  provider reference is retained.

## Assumptions

- Assumes feature 006 (tenancy & organizations) is delivered (the organization every plan, product,
  subscription, invoice, payment, and entitlement is scoped to and the explicit tenant context).
- Assumes feature 008 (auth, identity & authorization) is delivered (administrator/learner roles,
  resource-scoped permission checks via `PolicyService.canManageMembers`, and the entitlement registry
  this feature fills so the paywall goes live without inverting the layering).
- Assumes feature 015 (enrollment & access) is delivered (the access-gating point that consults this
  feature's entitlement decision; billing supplies the resolver 015 already consults).
- Assumes feature 028 (integrations & webhooks) is delivered (the verified, replay-safe, idempotent
  inbound channel through which a payment provider's reports would be received; the provider-webhook path
  calls this feature's exactly-once settlement directly).
- Assumes feature 007 (internationalization & localization) is delivered (locale-correct currency/number
  formatting; INR default).
- Open questions from the source prompt are resolved by deferral without blocking the MVP: the first
  release sells per-course prices and recurring subscriptions in a single currency (INR) with no tax
  modeling (FR-018), no proration/partial refunds and no refund operation (FR-017 of the prompt),
  no self-service cancel/renewal/dunning job (parts of FR-006/FR-007), no paginated invoice/payment
  history endpoint (part of FR-011), and a dedicated billing provider-webhook adapter (FR-008) — all
  documented follow-ups; checkout/billing-management web UI is delivered by feature 030.

**Implements** BILL; **satisfies** Articles X, XII, XVIII (also II, IV, V).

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
