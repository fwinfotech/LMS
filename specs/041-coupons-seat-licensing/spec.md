# Feature Specification: Coupons & B2B Seat Licensing

**Feature ID:** `041-coupons-seat-licensing`
**Status:** Draft
**Inputs:** `speckit-prompts/041-coupons-seat-licensing/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Let organizations win and convert learners through promotional discount codes and free trials, and let
a business buy access in bulk and hand it out — an administrator purchases a pool of seats and assigns
or revokes them to learners, where each assigned seat grants that learner paid access to the covered
content, so that paid learning can be discounted, trialled, and licensed at scale without anyone paying
twice or holding access they are no longer entitled to.

> **Context (why this slice exists):** This extends **029 (billing & payments)**, which today sells only
> a single per-course price or a flat recurring subscription and has **no notion of a discount code, a
> free trial, or a pool of seats** an administrator assigns to people (029's `Product`/`Plan`/`Invoice`
> entities and its exactly-once settlement carry no coupon or seat concept). It composes **015
> (enrollments & access)** for the access grant a seat assignment produces and the access removal a
> revoke produces, and the live access decision from **029/039 (entitlement)** that a discounted, seat-,
> or trial-based purchase still flows through. It is org-scoped under **006 (tenancy & organizations)**,
> reusing the organization as the owner of every coupon, seat pool, and assignment — the org-level
> licensing 006 anticipates. The gap closed: discounts, trials, and B2B bulk seat licensing on top of a
> billing capability that only knows full-price single purchases.

## Clarifications

### Session 2026-06-20

- Q: When a fixed-amount code exceeds the price, does the amount clamp to zero or is there a minimum chargeable amount? → A: **Clamp to zero (free), never negative** — the discount caps at the price so the amount due is `max(0, price − discount)`; a code never pays the learner and never produces a credit or refund (fail-closed on money; clamp-to-zero is the standard checkout behavior).
- Q: At most one code per purchase, or may a percentage and a fixed-amount code combine? → A: **At most one coupon per purchase (no stacking)** — the single applied code replaces any prior code; stacking is explicitly refused with a named reason (simplest, predictable, prevents unbounded discount; multi-code is a later, opt-in enhancement).
- Q: On revoke, is the learner's learning progress retained for possible reassignment, and may a freed seat be reassigned immediately? → A: **Progress is retained (never erased on revoke) and the freed seat is reassignable immediately** — revoke withdraws access and frees the seat synchronously, but the enrollment's progress/records persist so a reassigned seat (to the same or another learner) resumes cleanly; only entitlement/access is withdrawn (preserves learner work; matches DPDP retention separate from access state).
- Q: At trial end, is a saved payment instrument auto-charged to convert, or does the trial simply lapse to no-access? → A: **The trial lapses to no-access at window end; no auto-charge** — conversion requires an explicit learner-initiated paid purchase; no silent billing of a stored instrument (fail-closed on money and consent; avoids surprise charges, especially for minors).
- Q: May assigning a seat also invite a new member into the organization, or must the learner already be a member? → A: **The learner MUST already be a member of the organization; assignment never invites or creates a member** — assignment to a non-member is refused with a named reason; inviting/onboarding is a separate, explicit membership action (org-scoping integrity; keeps licensing and membership concerns separate, avoids implicit cross-boundary account creation).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an organization administrator buying for my workforce, I want to purchase a pool of
  seats and assign them to individual learners — and revoke them later — so that I can license paid
  access in bulk and reclaim a seat when someone leaves or no longer needs it.
  - Acceptance (Given/When/Then):
    - **Given** I am an authorized administrator and a paid offering in my organization, **When** I buy a
      pool of a stated number of seats, **Then** a seat pool is recorded for my organization showing the
      total, how many are assigned, and how many remain available.
    - **Given** a seat pool with at least one available seat, **When** I assign a seat to an eligible
      learner in my organization, **Then** that learner gains paid access (an entitlement and an active
      enrollment to the covered content), one seat moves from available to assigned, and the same learner
      is never given two seats for the same offering.
    - **Given** a learner holding an assigned seat, **When** I revoke that seat, **Then** the learner
      immediately loses the seat-granted access, the seat returns to the available pool for reassignment,
      and the historical record that they once held it is preserved.
    - **Given** a pool with no available seats, **When** I try to assign another, **Then** the assignment
      is refused and I am told the pool is exhausted.

- **P2:** As an administrator running a promotion, I want to create discount codes that reduce the price
  of a purchase, so that I can offer time-limited or capped discounts and a learner pays less at checkout.
  - Acceptance (Given/When/Then):
    - **Given** I am an authorized administrator, **When** I create a code as a percentage or a fixed
      amount with an optional expiry, an optional total-redemption cap, an optional per-learner cap, and a
      scope (any purchase, a specific course, or a category), **Then** the code becomes redeemable only
      within my organization and only for purchases it is scoped to.
    - **Given** a valid, unexpired, in-scope code with redemptions remaining, **When** a learner applies it
      to a matching purchase, **Then** the amount due is reduced by the code's value, the purchase settles
      at the reduced amount, and one redemption is counted against the code and the learner.
    - **Given** an expired code, an exhausted cap, an out-of-scope purchase, or a per-learner cap already
      reached, **When** the learner applies the code, **Then** it is refused with the specific reason and
      the amount due is unchanged.

- **P3:** As a learner (or an administrator on my behalf), I want to start a free trial of a paid course
  or plan, so that I can experience the content before paying and access ends cleanly if I do not convert.
  - Acceptance (Given/When/Then):
    - **Given** a paid offering I have not yet trialled, **When** I start its free trial, **Then** I gain
      temporary access for the trial window, and I cannot start a second trial of the same offering.
    - **Given** an active trial, **When** the trial window ends without a successful purchase, **Then** my
      trial access lapses automatically and paid content is gated again.

## Functional requirements

- **FR-001:** The system MUST let an authorized administrator create a discount code that reduces a
  purchase by either a percentage or a fixed amount, scoped to their organization only.
- **FR-002:** The system MUST let a code carry an optional expiry date, an optional cap on total
  redemptions, and an optional cap on redemptions per learner, and MUST refuse a code that is expired,
  has reached its total cap, or whose per-learner cap the applying learner has reached, naming the reason.
- **FR-003:** The system MUST let a code be scoped to any purchase, to a specific course, or to a
  category, and MUST refuse application of a code to a purchase outside its scope.
- **FR-004:** The system MUST apply a valid in-scope code at checkout so that the amount due is reduced by
  the code's value and the purchase settles at the reduced amount, recording one redemption against the
  code and the applying learner. When a fixed-amount code's value exceeds the purchase price, the amount
  due MUST clamp to zero (a free purchase) and MUST never go negative — the code reduces the amount due by
  at most the price and MUST NOT produce a credit, refund, or payout to the learner.
- **FR-005:** The system MUST allow at most one coupon per purchase (no stacking): applying a code to a
  purchase that already has a code MUST replace the prior code, and any attempt to combine two codes on a
  single purchase MUST be refused with a named reason rather than silently summing the discounts. Exactly
  one redemption is ever recorded per settled purchase.
- **FR-006:** The system MUST let an authorized administrator purchase, for their organization, a pool of a
  stated number of seats tied to a paid offering, and MUST track the pool's total, assigned, and available
  counts so the three always reconcile.
- **FR-007:** The system MUST let an authorized administrator assign an available seat from a pool to an
  eligible learner of the same organization, and on assignment MUST grant that learner paid access to the
  covered content (establishing the entitlement and an active enrollment) and decrement the available count.
- **FR-008:** The system MUST treat repeated identical seat-assignment requests for the same learner and
  offering as safe, producing at most one held seat and one granted access regardless of how many times the
  request is received, and MUST never consume more than one seat for a single learner-and-offering.
- **FR-009:** The system MUST refuse a seat assignment when the pool has no available seats, naming the
  reason, and MUST never let assigned-plus-available exceed the pool total.
- **FR-010:** The system MUST let an authorized administrator revoke an assigned seat, after which the
  learner immediately loses the seat-granted access while the historical record that they held it is
  preserved (the assignment becomes inactive, not erased), and the seat returns to the available pool. On
  revoke the system MUST retain the learner's enrollment learning progress and records (only the
  seat-granted entitlement/access is withdrawn, never the learner's work), and the freed seat MUST become
  available for immediate reassignment — to the same learner (who then resumes from retained progress) or
  to another eligible learner — with no cooldown.
- **FR-011:** The system MUST let a learner (or an administrator on their behalf) start a time-boxed free
  trial of a paid offering, granting temporary access that lapses automatically when the trial window ends,
  and MUST allow at most one trial per learner per offering.
- **FR-012:** The system MUST ensure trial access ends without manual intervention at the end of the trial
  window, after which the paid content is gated again unless a valid paid entitlement exists. At trial end
  the trial MUST simply lapse to no-access; the system MUST NOT auto-charge a saved payment instrument —
  conversion requires an explicit, learner-initiated paid purchase, so no learner (including a minor) is
  ever billed without an affirmative purchase action.
- **FR-013:** The system MUST scope every coupon, redemption, seat pool, seat assignment, and trial to
  exactly one organization, and MUST never read, apply, or modify another organization's coupons, pools,
  assignments, or trials (a code or a pool in one organization never affects another).
- **FR-014:** The system MUST grant seat- and trial-based access through the platform's existing
  entitlement decision so that paid content is gated consistently however access was obtained (full price,
  discounted purchase, assigned seat, or active trial), and MUST withdraw it on revoke or trial expiry.
- **FR-015:** The system MUST restrict creating coupons, buying and assigning/revoking seats, and starting
  trials on others' behalf to authorized administrators; a learner MUST only be able to apply a code to
  their own purchase and start their own trial.
- **FR-016:** The system MUST record each coupon redemption and each seat assignment, revocation, and trial
  start/expiry as a reviewable, tamper-evident administrative event attributable to the acting principal.
- **FR-017:** The system MUST express every discounted amount and the value of any monetary discount in a
  stated currency, defaulting to the platform's primary-market currency, with locale-correct presentation.
- **FR-018:** The system MUST assign seats only to learners who already belong to the assigning
  organization; an attempt to assign a seat to a non-member MUST be refused with a named reason. Seat
  assignment MUST NOT invite, onboard, or create an organization member as a side effect — adding a member
  is a separate, explicit membership action that must complete before a seat can be assigned.

## Key entities (plain-language business concepts)

- **Coupon (discount code):** a redeemable code owned by one organization — its value (a percentage or a
  fixed amount), an optional expiry, an optional total-redemption cap and per-learner cap, and a scope
  (any purchase / a specific course / a category). Valid only within its organization and scope.
- **Redemption:** the record that a specific learner applied a specific coupon to a specific purchase,
  capturing the amount discounted and the time; counts toward the coupon's total and per-learner caps. At
  most the per-learner cap of redemptions per `(organization, coupon, learner)`.
- **Seat pool:** a quantity of seats an organization bought against a paid offering — its total, its
  assigned count, and its available count (total = assigned + available); belongs to one organization.
- **Seat assignment:** the link giving one learner a seat from a pool — a status (`assigned` or `revoked`),
  the time granted, and the time ended if revoked; while `assigned` it confers paid access to the covered
  content. At most one active assignment per `(organization, pool, learner)`.
- **Trial:** a time-boxed grant of temporary access to a paid offering for one learner — a start, an end,
  and a state (`active`, `lapsed`, `converted`); confers entitlement only while active. At most one per
  `(organization, learner, offering)`.
- **Entitlement (referenced):** the existing live access decision other features consult; a seat
  assignment or active trial makes it grant access, and a revoke or expiry makes it refuse — owned by
  billing/entitlement, not redefined here.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An administrator can buy a pool and assign a seat so the learner reaches the covered paid
  content in 3 steps or fewer after assignment.
- **SC-002:** A seat pool's assigned and available counts always sum to its total, and assigned-plus-
  available never exceeds the total, across the full test suite (proven by the invariant gate).
- **SC-003:** A single intent to assign a seat to a given learner for a given offering results in exactly
  1 held seat and 1 granted access, even when the request is received multiple times in quick succession.
- **SC-004:** A learner whose seat is revoked loses the seat-granted access immediately on confirmation
  (the access check returns refused), and the freed seat becomes available for reassignment.
- **SC-005:** A valid in-scope code reduces the amount due by exactly its value; an expired, exhausted,
  out-of-scope, or per-learner-capped code changes the amount by 0 and is refused with the specific reason.
- **SC-006:** 0 coupons, pools, seat assignments, or trials are ever read, applied, or modified across
  organizations; a code or pool in one organization affects 0 purchases or learners in another (proven by
  the invariant gate).
- **SC-007:** A free trial grants access for its window and lapses to no-access automatically at the
  window's end with 0 manual intervention; a learner can hold at most 1 trial per offering.
- **SC-008:** 100% of attempts to create coupons, buy or assign/revoke seats, or start trials for others by
  someone without administrator authority are refused.
- **SC-009:** A coupon's total and per-learner redemption caps are never exceeded, even when the same code
  is applied many times in quick succession.

## Assumptions

- Assumes feature 029 (billing & payments) is delivered (the plans/products, invoices, payments, exactly-
  once settlement, and the entitlement decision a discounted, seat-, or trial-based purchase still flows
  through; this slice adds discount, seat, and trial concepts the current billing build does not model).
- Assumes feature 015 (enrollment & access) is delivered (the access grant a seat assignment produces and
  the access removal a revoke produces, via the existing enrollment grant and its access decision).
- Assumes feature 039 (entitlement) — the live access decision other features consult — is delivered (or
  is provided by 029's entitlement resolver); a seat or active trial makes it grant, a revoke/expiry makes
  it refuse, without inverting the layering.
- Assumes feature 006 (tenancy & organizations) is delivered (the organization that owns every coupon,
  pool, assignment, and trial, and the explicit tenant context; the org-level licensing this slice uses).
- Assumes feature 008 (auth & authorization) is delivered (administrator/learner roles and resource-scoped
  permission checks) and feature 007 (i18n) is delivered (locale-correct currency formatting, INR default).
- Assumes feature 003 (jobs & events foundation) is delivered (the reliable mechanism by which a trial is
  lapsed automatically at its window's end, off the request path, exactly once).
- The first release supports percentage and fixed-amount codes, at most one coupon per purchase (no
  stacking), org-bought seat pools with assign/revoke, and time-boxed trials in a single currency (INR).
  The clarify pass settled the open questions (see Clarifications): a fixed-amount discount clamps the
  amount due to zero and never goes negative (FR-004); only one coupon applies per purchase (FR-005);
  revoke retains the learner's progress and frees the seat for immediate reassignment (FR-010); a trial
  lapses to no-access at window end with no auto-charge (FR-012); and a seat may be assigned only to an
  existing organization member, never inviting a new one (FR-018).

**Implements** BILLING-SEATS; **satisfies** Articles IV, V, X, XIV (also II, VI).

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
