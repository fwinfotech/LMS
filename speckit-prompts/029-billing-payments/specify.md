Organizations and learners pay for access — by subscribing to a plan or purchasing an individual course — so that paid learning can be sold, access to paid content is granted only to those who have paid, and every charge, invoice, and refund is recorded accurately; the platform manages plans, subscriptions, invoices, and payments, decides who is entitled to which paid content, and stays in agreement with the payment provider's record of every transaction, with each money operation taking effect exactly once even when requests or provider messages are repeated.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner (or an organization administrator paying on behalf of learners), I want to pay for a plan or a course and immediately gain access to the paid content, so that I can start learning right after a successful payment.
    Acceptance (Given/When/Then):
      - Given an available plan or purchasable course in my organization and my intent to buy it, When I complete a successful payment, Then a paid record is created, an invoice marked paid is produced, my entitlement to the corresponding content is established, and I gain access to that content.
      - Given a payment attempt that the provider declines or that fails, When the failure is recorded, Then no entitlement is granted, no access is opened, and I am told the payment did not succeed and why in plain terms.
      - Given I retry the same purchase because I am unsure it went through (the same intent submitted more than once), When the retries are processed, Then I am charged at most once and end with exactly one paid record and one entitlement.
- P2: As an organization administrator, I want to manage subscriptions for my organization — see current plan and status, view invoices and payment history, and cancel — so that I can control what my organization pays for and keep accurate financial records.
    Acceptance (Given/When/Then):
      - Given my organization holds an active subscription, When I view billing, Then I see the current plan, its status and renewal date, and a paginated list of invoices and payments scoped only to my organization.
      - Given an active subscription, When I cancel it, Then it stops renewing per the cancellation rule and entitlement to the plan's paid content ends at the point dictated by that rule, with the change recorded.
      - Given a subscription whose renewal payment fails, When the failure is recorded, Then the subscription enters a clearly named non-paying state and entitlement to its paid content is suspended until payment succeeds.
- P3: As the platform, I want to reconcile the payment provider's record of transactions with my own and have access decisions follow entitlements, so that the two records never silently diverge and paid content is correctly gated everywhere.
    Acceptance (Given/When/Then):
      - Given the provider reports an event about a payment, refund, or subscription change, When that event is received (including if it is delivered more than once or out of order), Then my records are brought into agreement exactly once, with no double-charge, double-refund, or duplicate entitlement.
      - Given a learner requests access to paid content, When the access decision is made, Then access is granted only if a current, valid entitlement covers that content, and is refused otherwise with a reason.
      - Given a refund is issued for a purchase, When it is recorded, Then the corresponding entitlement is revoked or adjusted according to the refund rule and the change is recorded.

Functional requirements:
- FR-001: The system MUST let an authorized person buy a plan or a purchasable course for themselves or for their organization, and on a successful payment MUST establish the corresponding entitlement and grant access to the paid content.
- FR-002: The system MUST be the authority that decides whether a given person is entitled to given paid content, and other parts of the platform MUST rely on this decision to gate paid content rather than deciding for themselves.
- FR-003: The system MUST ensure each money operation (a charge, a refund, the application of a provider event) takes effect exactly once, so that repeated requests or repeated provider messages never cause a double charge, double refund, or duplicate entitlement.
- FR-004: The system MUST treat repeated identical purchase or payment requests as safe, producing at most one charge and one paid record for a single buying intent regardless of how many times the request is received.
- FR-005: The system MUST record, for every purchase, an invoice that itemizes what was bought, the amount, the currency, any applicable tax, and its paid/unpaid/refunded status.
- FR-006: The system MUST manage subscriptions through their full life — start, renew, enter a non-paying state when a renewal payment fails, cancel, and end — and MUST keep each subscription's entitlement consistent with its current state.
- FR-007: The system MUST suspend the entitlement tied to a subscription when it stops paying, and MUST restore it when payment succeeds again, with no manual data fix-up required.
- FR-008: The system MUST receive and apply the payment provider's reports of payments, refunds, and subscription changes, accepting them only when their authenticity is verified, ignoring already-applied or stale reports, and bringing the platform's records into agreement with the provider's.
- FR-009: The system MUST keep its own record of transactions reconciled with the provider's and MUST make any disagreement detectable rather than letting the two records silently diverge.
- FR-010: The system MUST refuse access to paid content when no current valid entitlement covers it, and MUST grant access when one does, naming the reason when access is refused.
- FR-011: The system MUST let an authorized person view, for their organization only, the current plan and status, invoices, and payment history, presented in pages for large histories.
- FR-012: The system MUST scope every plan offering, subscription, invoice, payment, and entitlement to exactly one organization and MUST never read or modify another organization's billing data.
- FR-013: The system MUST express all monetary amounts in a stated currency and MUST format and present them according to the buyer's locale, defaulting to the platform's primary market currency.
- FR-014: The system MUST restrict who may purchase on behalf of an organization, manage or cancel subscriptions, and view billing records to authorized administrators, while a learner may purchase for themselves where self-purchase is permitted.
- FR-015: The system MUST record sensitive billing actions (purchases, refunds, cancellations, plan changes, and entitlement grants and revocations) so they can later be reviewed.
- FR-016: The system MUST not request, store, or expose raw payment-instrument secrets, delegating the capture of payment details to the payment provider.
- FR-017: The system MUST support issuing refunds for eligible purchases and MUST adjust or revoke the related entitlement according to the refund rule. [NEEDS CLARIFICATION: are partial refunds and proration on mid-term plan changes in scope at launch, or only full refunds and end-of-term changes?]
- FR-018: The system MUST apply the applicable tax to purchases and reflect it on invoices. [NEEDS CLARIFICATION: which tax regime applies (e.g. GST) and is tax handled in-platform or delegated to the payment provider?]
- FR-019: The system MUST define the plan model on offer — whether access is sold per occupied seat, per individual course, as a recurring subscription, or a combination. [NEEDS CLARIFICATION: which of per-seat, per-course, and recurring-subscription pricing are offered at launch?]

Key entities (plain-language business concepts, with key attributes/relationships):
- Plan: a sellable offering an organization or learner can buy — its name, price, currency, billing cadence (one-time or recurring), and the paid content it unlocks; belongs to exactly one organization context.
- Subscription: an ongoing agreement to pay for a plan over time; has a status (for example active, non-paying, cancelled, ended), a renewal schedule, the buyer, and the entitlement it confers; belongs to one organization.
- Invoice: the itemized record of what was charged for a purchase or renewal — line items, amount, currency, tax, and status (paid, unpaid, refunded); tied to a payment and an organization.
- Payment: a single attempt to move money for a purchase or renewal — its amount, currency, outcome (succeeded, failed, refunded), and the provider's reference; belongs to one organization.
- Entitlement: the current right of a person or organization to access specific paid content, derived from a successful payment or active subscription; consulted by access decisions and revocable on refund or non-payment.
- Refund: the return of money for a prior payment, fully or in part, that adjusts the related invoice and entitlement.
- Provider event: a report from the payment provider about a payment, refund, or subscription change, applied at most once to keep records in agreement.
- Billing notification: the business event announcing a billing state change (such as payment succeeded, subscription lapsed, or entitlement changed), consumed by other capabilities rather than produced for direct use.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: A buyer can complete a successful purchase and reach the paid content it unlocks in 4 steps or fewer.
- SC-002: A single buying intent results in at most 1 charge and exactly 1 entitlement, even when the purchase request is received up to 5 times in quick succession.
- SC-003: 0 charges, refunds, or entitlements are ever applied more than once for a single underlying transaction, including when the provider's report of it arrives up to 5 times or out of order.
- SC-004: 100% of access requests to paid content are granted only when a current valid entitlement covers them and refused with a named reason otherwise.
- SC-005: 0 billing records (plans, subscriptions, invoices, payments, entitlements) are ever read or modified across organizations.
- SC-006: A successful payment establishes the corresponding entitlement and opens access to the paid content within 5 seconds of the payment being confirmed.
- SC-007: When a subscription's renewal payment fails, its paid content access is suspended within 10 seconds of the failure being recorded, and is restored within 10 seconds of a later successful payment.
- SC-008: At least 99.9% of the platform's recorded transactions agree with the payment provider's record at any reconciliation point, and 100% of disagreements are surfaced for review rather than hidden.
- SC-009: 100% of attempts to purchase for an organization, manage subscriptions, or view billing records by someone without the required authority are refused.
- SC-010: 0 raw payment-instrument secrets are ever stored by or retrievable from the platform.

Assumptions:
- Assumes feature 006 (tenancy & organizations) is already delivered (provides the organization that every plan, subscription, invoice, payment, and entitlement is scoped to and the explicit tenant context).
- Assumes feature 008 (auth, identity & authorization) is already delivered (provides the administrator/learner roles and resource-scoped permission checks, and the access-entitlement decision point that defaults to permitted until this feature supplies the paid-access rules).
- Assumes feature 015 (enrollment & access) is already delivered (provides the access-gating point that consults this feature's entitlement decision so paid courses are gated by payment); this is a gated dependency — billing supplies the entitlement decision that 015 already consults.
- Assumes feature 028 (integrations & webhooks) is already delivered (provides the verified, replay-safe, idempotent channel through which the payment provider's reports are received).
- Assumes feature 007 (internationalization & localization) is already delivered (provides locale-aware currency and number formatting, primary-market currency default).
- Assumes feature 003 (jobs & events foundation) is already delivered (provides the reliable mechanism used to announce billing state changes exactly once to downstream consumers).
- Default assumption pending clarification: the first release sells at least one purchasable form of paid access with a single primary-market currency, full refunds, and end-of-term subscription changes; the exact payment provider, the precise plan model (per-seat / per-course / recurring), proration and partial refunds, and the tax regime are recorded as open questions above and may be narrowed without blocking the MVP.

Implements BILL; satisfies Articles X, XII, XVIII.
