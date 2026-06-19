# Research: Billing & Payments

**Feature ID:** `029-billing-payments`

Key decisions taken in the shipped slice, with the alternatives considered.

## D1 — Exactly-once money via a DB unique constraint, not a Redis Idempotency-Key interceptor
- **Decision:** `BillingPayment` carries a caller-supplied `idempotencyKey` with `@@unique([tenantId,
  idempotencyKey])`. `pay()` attempts the insert; on `P2002` it looks up and returns the existing payment
  flagged `duplicate=true`. The invoice→paid flip and subscription activation are guarded by
  `status !== 'paid'`, so a duplicate is a no-op on state.
- **Alternatives:** a Redis-backed Idempotency-Key interceptor (the prompt's design). Rejected as the sole
  mechanism — Redis is not the system of record for money and its dedup window can lapse; the constraint is
  durable and survives restarts. The interceptor remains a documented follow-up layered on top.

## D2 — Entitlement derived live, not stored
- **Decision:** `BillingEntitlementService.isEntitled` computes access on read: no/inactive product → allow
  (free); active unexpired subscription whose plan covers the course → allow; a paid course invoice → allow;
  else deny.
- **Alternatives:** a materialized `Entitlement` table updated on settle/refund/lapse. Rejected for the MVP
  — a second source can drift from payment/subscription state, breaking the entitlement-consistency
  invariant; deriving it keeps the two always in agreement and is fast enough for the access-check.

## D3 — Fill the paywall via the 008 registry, no inverted dependency
- **Decision:** billing registers its resolver into the 008 `EntitlementRegistry` at `onModuleInit`; the
  `DefaultEntitlementAdapter` delegates to it, so the 015 paywall goes live. Auth/enrollments never import
  billing.
- **Alternatives:** having 015/008 import billing directly (inverts the dependency / clean-architecture
  layering) or a config flag. The registry indirection keeps the dependency arrow pointing the right way
  (Art. XII) and preserves default-allow until billing is present.

## D4 — Amount-integrity before any charge
- **Decision:** `pay()` rejects a settlement whose `amountCents` differs from the invoice with a
  `ConflictError` before creating any payment.
- **Alternatives:** trust the caller's amount, or reconcile after the fact. Rejected — pre-check is cheap
  and prevents a wrong charge from ever being recorded (no after-the-fact correction needed).

## D5 — Scope: per-course price + recurring subscription, INR, no tax/refund/dunning in this slice
- **Decision:** ship `BillingProduct` (per-course price) and `BillingPlan` (recurring subscription covering
  all or specific courses) in INR; amounts are tax-inclusive at the recorded price.
- **Alternatives:** per-seat pricing, proration/partial refunds, tax modeling, a renewal/dunning job, and a
  provider-event ledger + reconciliation (the prompt's fuller surface). Deferred as documented follow-ups —
  the MVP proves the headline correctness property (exactly-once money + live paywall) without them.

## D6 — Provider integration through the 028 channel; only a reference retained
- **Decision:** no raw payment-instrument secrets are stored; `BillingPayment.providerRef` holds only an
  opaque provider reference. A provider webhook would call `BillingService.pay` through the 028 verified,
  replay-safe, idempotent inbound channel, reusing the same exactly-once key.
- **Alternatives:** a live provider SDK adapter and a dedicated billing webhook route. Deferred — the
  settlement path is provider-agnostic and the 028 channel already exists; a concrete adapter is a
  follow-up. No card data is ever logged.
