# Quickstart: Refunds, Renewals & Dunning

**Feature ID:** `042-refund-renewal-dunning`

Demonstrates the slice end-to-end: refund a charge (exactly-once, with a credit note and access revoke),
renew a subscription at-most-once, walk a bounded dunning cycle (recover vs exhaust), cancel end-of-period
vs immediate-with-proration, and confirm tenant isolation, the DLQ, and the missed-tick alarm.

## Prerequisites
- A running `apps/api` and `apps/worker` against local Postgres + Redis (see the run-full-stack-locally
  memory; Redis is required here for the BullMQ renewal/dunning queues).
- An organization with a paid course product and a subscription plan (029), a settled course payment, and an
  active subscription (029's `BillingService.pay` / `checkoutSubscription`).
- 038 and 039 may be absent — 042 falls back to its default `NoopCreditNoteAdapter` and a 029-delegating
  revoke (research D8); the flows below still pass.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- billing        # refund/renewal/dunning integration + unit suites
# or run the whole gate (includes the hard invariant gate, Art. XXI)
pnpm gate
# the named invariant suite specifically:
pnpm test:invariants:gate
```
The integration suites (`apps/api/src/modules/billing/refund.integration.test.ts`,
`renewal.integration.test.ts`, `dunning.integration.test.ts`) and the invariant suite
(`refund-renewal.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped when no test DB is
configured. The `Clock` is injected so dunning day-1/3/5 and grace day-7 are deterministic.

## Demo over HTTP
Authenticate as an organization administrator (and separately as the owning learner). Set
`Authorization` / `X-Org-Id` as usual.

1. **Full refund + access revoke** — refund a settled one-course payment:
   ```
   POST /v1/billing/payments/{paymentId}/refund
   Idempotency-Key: refund-intent-1
   {}
   → 201 { "kind": "full", "amountCents": 100000, "creditNoteRef": "...", "entitlementRevoked": true, "duplicate": false }
   ```
   The buyer can no longer open the paid course (entitlement revoked via 039's port).
2. **Idempotent re-send** (simulates a redelivered request) — same intent key:
   ```
   POST /v1/billing/payments/{paymentId}/refund   Idempotency-Key: refund-intent-1   {}
   → 201 { ..., "duplicate": true }   # no second refund, no second credit note
   ```
3. **Partial refund keeps access** — on a different settled payment:
   ```
   POST /v1/billing/payments/{otherPaymentId}/refund   Idempotency-Key: refund-intent-2
   { "amountCents": 30000 }
   → 201 { "kind": "partial", "remainingCents": 70000, "entitlementRevoked": false }
   ```
   Reading the payment shows `refundedCents: 30000`; access stays intact.
4. **Renewal (at-most-once)** — advance the clock to within `renewalLeadDays` of `currentPeriodEnd` and run
   the sweep (worker `billing.renewal` mode). A renewal invoice is raised, settled, and the subscription
   extended one period. Re-running the same tick extends nothing further (period-keyed `runOnce`).
5. **Dunning — recover** — force the renewal settlement to fail: the subscription moves to `past_due`, a
   `SubscriptionDunning` cycle starts (grace 7d, retries day 1/3/5), a `PaymentFailed` message is emitted.
   Advance to day 1 and make the retry succeed → subscription returns to `active`, the cycle is `recovered`,
   and **zero** further retries/messages are emitted.
6. **Dunning — exhaust** — on another subscription, keep all three retries failing. At day 7 the `billing.lapse`
   tick cancels the subscription and revokes entitlement; access is withdrawn only now (FR-008).
7. **Cancel end-of-period (learner, no money)**:
   ```
   POST /v1/billing/subscriptions/{id}/cancel   { "policy": "end_of_period" }
   → 200 { "policy": "end_of_period", "prorationCents": 0, "accessEndsAt": "<currentPeriodEnd>" }
   ```
8. **Cancel immediate with proration (admin)**:
   ```
   POST /v1/billing/subscriptions/{id}/cancel   Idempotency-Key: cancel-1
   { "policy": "immediate", "refundUnused": true }
   → 200 { "prorationCents": 12000, "creditNoteRef": "...", "accessEndsAt": "<now>" }
   ```
   The unused-day fraction is computed by the whole-calendar-day rule in the org timezone (FR-010).

## Negative paths
- A **learner** issuing a refund → `403` (admin-only, FR-018).
- A learner requesting `immediate`+`refundUnused` while `selfServiceRefundEnabled=false` → `403`
  (fail-closed on money movement, FR-009).
- A partial refund that would push the cumulative total over the original charge → `409`
  (`refund-exceeds-charge`, INV-R2).
- Cancelling an already-`canceled` subscription → `409`.
- A refund/cancel/renewal under a **different organization** sees nothing and moves no money (tenant
  isolation, INV-R8 / SC-008).

## Job-safety checks
- **DLQ:** make a dunning retry throw repeatedly until `attempts` is exhausted → the BullMQ job lands in the
  failed set (`removeOnFail: false`) rather than being lost or retried forever (FR-012, SC-006).
- **Missed tick:** skip a scheduled renewal/dunning sweep past its tolerance → `isTickMissed` raises exactly
  one alarm (FR-013, SC-007).
- **Re-run safety:** replay the renewal and dunning ticks → 0 double-charges, 0 double-refunds, 0
  double-revocations (INV-R10, SC-006), proven by `refund-renewal.invariant.test.ts`.
