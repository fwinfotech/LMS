# Contracts: Refunds, Renewals & Dunning — REST routes & internal ports

**Feature ID:** `042-refund-renewal-dunning`

All HTTP routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization and principal from the authenticated user. OpenAPI tag: `billing` (extends 029's surface).
Non-idempotent money POSTs require an `Idempotency-Key` header (Art. X). Routes are added to the OpenAPI 3.1
doc and `@repo/api-client` is regenerated.

## Issue a refund (admin-only)

```
POST /v1/billing/payments/{paymentId}/refund
Idempotency-Key: <refund-intent-key>   (required)
```

Refunds a settled payment in full or in part, records the refund against the original charge, issues a GST
credit note (via 038's `CreditNotePort`), and — for a full one-course purchase — revokes the buyer's
entitlement (via 039's `RevokeEntitlementPort`). Exactly-once on the intent key: a re-sent request returns
the existing refund without refunding again.

- **Auth:** administrator only (`PolicyService.canManageMembers`). A learner may **not** issue a refund.
- **Request body:**

```json
{ "amountCents": 50000, "reason": "goodwill" }
```

  Omit `amountCents` (or send the full remaining balance) for a full refund.
- **Success:** `201 Created`:

```json
{
  "refundId": "<uuid>",
  "kind": "partial",
  "amountCents": 50000,
  "currency": "INR",
  "creditNoteRef": "CRN/2026-27/000045",
  "remainingCents": 50000,
  "entitlementRevoked": false,
  "duplicate": false
}
```

  A redelivered intent returns the same body with `"duplicate": true` and no second refund/credit note.
- **Errors:**
  - `403 Forbidden` — caller is not an administrator (`ForbiddenError`).
  - `409 Conflict` — `amountCents` would push the cumulative refunded total over the original charge
    (`ConflictError`, INV-R2), or the payment is not in a settled state (`not-settled`).
  - `422 Unprocessable Entity` — invalid/negative amount or unknown currency.
  - `404 Not Found` — payment not found in this organization.
  - `401 Unauthorized` — missing/invalid token.

## List a payment's refunds

```
GET /v1/billing/payments/{paymentId}/refunds
```

- **Auth:** administrator (full list) or the owning learner (their own payment).
- **Success:** `200 OK` — `PaymentRefundSummary`:

```json
{ "originalCents": 100000, "refundedCents": 50000, "remainingCents": 50000, "refunds": [ /* … */ ] }
```

- **Errors:** `403` (not owner/admin), `404` (payment not found), `401`.

## Cancel a subscription

```
POST /v1/billing/subscriptions/{subscriptionId}/cancel
Idempotency-Key: <key>   (required only for the immediate-with-proration variant)
```

End-of-period cancellation (default) stops further renewals and keeps access until the period ends, moving
no money. Immediate cancellation with a prorated refund is an explicit admin-only opt-in.

- **Auth:** the owning learner (end-of-period only) **or** an administrator (either policy). A learner
  requesting `immediate` with a refund is rejected unless `BillingConfig.selfServiceRefundEnabled` is on.
- **Request body:**

```json
{ "policy": "end_of_period" }
```

  or `{ "policy": "immediate", "refundUnused": true }` (admin).
- **Success:** `200 OK`:

```json
{
  "subscriptionId": "<uuid>",
  "policy": "immediate",
  "effectiveAt": "2026-06-20T00:00:00.000Z",
  "prorationCents": 12000,
  "creditNoteRef": "CRN/2026-27/000046",
  "accessEndsAt": "2026-06-20T00:00:00.000Z"
}
```

  End-of-period returns `prorationCents: 0`, no credit note, and `accessEndsAt = currentPeriodEnd`.
- **Errors:**
  - `403 Forbidden` — a learner attempting a refunding/immediate cancel without the self-service window
    enabled, or cancelling another account's subscription.
  - `409 Conflict` — the subscription is already `canceled` (`ConflictError`).
  - `404 Not Found` — subscription not found in this organization.
  - `401 Unauthorized`.

## Read / update org billing config (admin)

```
GET /v1/billing/config
PUT /v1/billing/config
```

- **Auth:** administrator only.
- **`PUT` body (all optional, validated):** `graceDays`, `retryDaysOffsets`, `defaultCancelPolicy`,
  `selfServiceRefundEnabled`, `cancelDayConsumed`, `renewalLeadDays`.
- **Success:** `200 OK` with the effective config (shipped defaults: 7-day grace, `[1,3,5]` retries,
  `end_of_period`, self-service refund off, cancel-day-consumed on).
- **Errors:** `403` (non-admin), `422` (e.g. negative `graceDays`, non-ascending offsets), `401`.

## Internal contracts (not HTTP routes)

### Scheduled money jobs (worker)
Periodic ticks claim due rows via `FOR UPDATE SKIP LOCKED`, wrap each per-entity effect in
`runOnce(messageId, '<handler>', …)`, run on BullMQ with bounded `attempts` + `removeOnFail: false` (DLQ),
and raise a missed-tick alarm via `isTickMissed(expectedAt, now, tolerance)` (Art. VII):

- **`billing.renewal`** — `RenewalService.sweepDue`: claims subscriptions within `renewalLeadDays` of
  `currentPeriodEnd`, raises a `kind='renewal'` invoice, settles via 029's `BillingService.pay` keyed on
  `(subscriptionId, periodIndex)`, extends one period at-most-once, emits `SubscriptionRenewed`.
- **`billing.dunning`** — `DunningService.recordFailure` (→ `past_due` + `SubscriptionDunning` cycle + emit
  `PaymentFailed`), `runRetry` (re-settle on each `retryDaysOffsets` tick, keyed on `(subscriptionId,
  attemptIndex)`; success → `recover` → `active` + stop, emit `DunningStepTaken`).
- **`billing.lapse`** — at `graceEndsAt` with the schedule exhausted, `DunningService.exhaust` cancels the
  subscription and revokes entitlement; the same path lapses a non-dunning subscription whose period ends
  without renewal (FR-014). Emits `SubscriptionCanceled` + `EntitlementRevoked`.

### Ports consumed (inverted dependencies, Art. XII)
- **`CreditNotePort.issueForRefund(refund) → creditNoteRef`** — supplied by 038; default
  `NoopCreditNoteAdapter` until 038 lands (research D5/D8).
- **`RevokeEntitlementPort.revokeForResource(tenantId, accountId, resourceId)` /
  `revokeForSubscription(tenantId, subscriptionId)`** — supplied by 039; default delegates to 029
  invoice-void / subscription-cancel so 029's derived entitlement check denies (research D6/D8).
- **029 `BillingService.pay(...)`** — the exactly-once settlement rail reused for renewal and dunning retries.

### Events emitted to the 003 outbox (single subscriber = 033)
`RefundIssued`, `SubscriptionRenewed`, `PaymentFailed`, `DunningStepTaken`, `SubscriptionCanceled`,
`EntitlementRevoked` (payloads in data-model.md). 042 emits only; 033's `NotificationOutboxSubscriber`
delivers the learner-facing messages (FR-007).

### Config
`BillingConfig` per org (grace/retry/cancel-policy/proration toggles); created lazily with shipped defaults.

## Deferred (not in this release)

- A live PSP auto-charge SDK behind a port (renewal/retry currently settle via 029's `pay` rail confirmed by
  the 028 webhook).
- Admin refund/dunning console + learner cancel UI in the web/admin surfaces over the regenerated client.
- Per-plan / per-subscriber dunning-schedule overrides; a Redis `Idempotency-Key` dedup layer atop the refund
  unique constraint.
