# Data Model: Refunds, Renewals & Dunning

**Feature ID:** `042-refund-renewal-dunning`
Extends 029's billing models (`BillingPayment`, `BillingInvoice`, `BillingSubscription`,
`BillingPlan` in `packages/database/prisma/schema.prisma`). New models live alongside them; the
subscription/invoice extensions are additive columns. Consumes 038's `CreditNotePort` and 039's
`RevokeEntitlementPort`; reuses 003's `OutboxEvent` + `ProcessedMessage`.

## Entities

### Refund
A money movement returning value against a prior settled `BillingPayment`. Immutable money ledger
(append-only); at most one per `(tenant, refundIntentKey)`.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `paymentId` | UUID | the settled `BillingPayment` being refunded |
| `invoiceId` | UUID | denormalized from the payment for the read index and the credit-note link |
| `refundIntentKey` | string | caller-supplied idempotency key; doubles as the `Idempotency-Key` header (FR-004) |
| `amountCents` | int | refunded amount in the currency minor unit; integer cents, no floats |
| `currency` | string | matches the original payment currency (default `INR`) |
| `kind` | enum | `full` \| `partial` — derived: `full` when this refund clears the remaining balance |
| `reason` | string? | optional admin note (cancellation / dispute / goodwill) |
| `creditNoteRef` | string? | the `CRN`-series number returned by 038's `CreditNotePort` (FR-003) |
| `providerRef` | string? | provider refund reference only — never a card secret (FR-017) |
| `actorId` | UUID | the administrator who issued the refund (FR-018) |
| `createdAt` | timestamp (UTC) | immutable issuance moment |

No `updatedAt` / `deletedAt` — a refund is written once and never mutated (append-only).

### SubscriptionDunning
The bounded retry cycle that follows a failed subscription payment. One in-flight cycle per subscription;
mutable operational state machine.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `subscriptionId` | UUID | the `BillingSubscription` in dunning |
| `status` | enum | `dunning` \| `recovered` \| `exhausted` |
| `firstFailedAt` | timestamp (UTC) | start of the grace window |
| `graceEndsAt` | timestamp (UTC) | `firstFailedAt + graceDays` (day-7 default); cancel/revoke fires here if unrecovered |
| `attemptsMade` | int | retries run so far (0..`retryDaysOffsets.length`) |
| `nextRetryAt` | timestamp (UTC)? | next scheduled retry; null once exhausted/recovered |
| `lastError` | string? | last settlement failure reason (truncated, no PII) |
| `recoveredAt` | timestamp (UTC)? | set when a retry succeeds and the subscription returns to active |
| `createdAt` / `updatedAt` | timestamp (UTC) | operational record |

### BillingConfig
Per-organization money-lifecycle settings. Mutable; one row per org.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | unique scope (one config per org, Art. IV) |
| `graceDays` | int | dunning grace window, default `7` (FR-006) |
| `retryDaysOffsets` | int[] | retry offsets from first failure, default `[1, 3, 5]` (FR-006) |
| `defaultCancelPolicy` | enum | `end_of_period` \| `immediate`, default `end_of_period` (FR-009) |
| `selfServiceRefundEnabled` | bool | learner self-service refund window, default `false` (FR-009, fail-closed) |
| `cancelDayConsumed` | bool | proration toggle — cancel day counts as consumed, default `true` (FR-010) |
| `renewalLeadDays` | int | how early the sweep raises the next invoice, default `1` |

### BillingSubscription (extended — owned by 029)
Additive columns on 029's model to carry the lifecycle 029 deferred.

| Field | Type | Notes |
|---|---|---|
| `status` | enum (extended) | now `active` \| `past_due` \| `canceled` (029 produced only `active`) |
| `currentPeriodStart` | timestamp (UTC) | period start, needed for the proration day-count (FR-010) |
| `cancelAtPeriodEnd` | bool | end-of-period cancel marker; no further renewals, access to period end (FR-009) |
| `canceledAt` | timestamp (UTC)? | when cancellation took effect |

### BillingInvoice (extended — owned by 029)
| Field | Type | Notes |
|---|---|---|
| `kind` | enum (extended) | now `course` \| `subscription` \| `renewal` (renewal invoices are distinguishable) |

## Value objects / enumerations

- **RefundAmount** — integer `amountCents` ≥ 1, ≤ the payment's remaining refundable balance; `full` when it
  clears the balance, else `partial`.
- **Proration** — pure helper `proration(periodChargeCents, periodStart, periodEnd, cancelAt, tz, cancelDayConsumed)`:
  `unusedFullDays ÷ totalDaysInPeriod × periodChargeCents`, day-counts in the org timezone `tz`, cancel day
  consumed per the toggle, rounded to the minor unit, clamped to `[0, periodChargeCents]` (FR-010).
- **DunningSchedule** — derived from `BillingConfig`: retry timestamps `firstFailedAt + offsetDays` for each
  `retryDaysOffsets`, and a terminal cancel at `firstFailedAt + graceDays`.
- **Refund.kind:** `full` \| `partial`.
- **Dunning.status:** `dunning` \| `recovered` \| `exhausted`.
- **Subscription.status:** `active` \| `past_due` \| `canceled`.
- **Invoice.kind:** `course` \| `subscription` \| `renewal`.
- **CancelPolicy:** `end_of_period` \| `immediate`.
- **refundIntentKey:** caller-supplied key making a refund exactly-once; also the `Idempotency-Key` header.

## Read models

- **PaymentRefundSummary** — computed on read for a payment: `{ originalCents, refundedCents, remainingCents,
  refunds: Refund[] }`, where `refundedCents` is the sum of the payment's refunds and `remainingCents =
  originalCents − refundedCents` (powers the cumulative-clamp check and the `GET …/refunds` route).
- **DunningStatusView** — `{ status, attemptsMade, nextRetryAt, graceEndsAt }` for the admin console.

## Invariants

- **INV-R1 AT-MOST-ONE-REFUND-PER-INTENT** — at most one `Refund` per `(tenantId, refundIntentKey)` (DB unique
  + P2002→duplicate); a redelivered request never issues a second refund or credit note (FR-004, SC-001).
- **INV-R2 CUMULATIVE-REFUND-BOUNDED** — the sum of a payment's refunds never exceeds the original charge;
  an over-refund is rejected with `ConflictError` (→ 409) and nothing is written (FR-001, SC-001).
- **INV-R3 CREDIT-NOTE-PARITY** — exactly one credit note per refund, for exactly the refunded amount/currency,
  linked to the original bill (FR-003, SC-001) — issued via 038's `CreditNotePort`.
- **INV-R4 RENEW-AT-MOST-ONCE** — a subscription is billed and extended at most once per period regardless of
  how many times the renewal tick runs (period-keyed `runOnce` + the at-most-once `pay` of 029) (FR-005,
  SC-003).
- **INV-R5 ACCESS-TRACKS-STATE** — entitlement is live only while `active` (or within the grace window) and is
  revoked exactly when the subscription is canceled, fully refunded, or its period lapses without renewal;
  revocation on dunning happens **only after** the bounded schedule is exhausted (FR-008/014, SC-002/004).
- **INV-R6 RECOVERY-STOPS-DUNNING** — once any retry succeeds the cycle is `recovered`, the subscription is
  `active`, and zero further retries or dunning messages are emitted (FR-008, SC-004).
- **INV-R7 PARTIAL-REFUND-KEEPS-ACCESS** — a partial refund that does not end the purchase leaves entitlement
  intact; only a full course refund revokes (FR-002, SC-002).
- **INV-R8 TENANT-ISOLATION** — every refund/credit-note/renewal/dunning/cancel/proration read/write filters by
  `tenantId`; no money is ever read, refunded, revoked, or notified across orgs (FR-015, SC-008).
- **INV-R9 NO-RAW-SECRETS** — only `providerRef` is retained on a refund; no card/instrument secret is stored
  or logged when retrying a charge or refunding (FR-017, SC-009).
- **INV-R10 JOB-IDEMPOTENCE** — every money-lifecycle tick is safe under re-run/redelivery via `runOnce`;
  exhausted work routes to the DLQ, never lost or retried forever (FR-011/012, SC-006).

## Domain events (via the 003 transactional outbox, `appendToOutbox`)

Emitted in the same transaction as the money write; 033's `NotificationOutboxSubscriber` is the single owner
that turns the learner-facing ones into messages (Art. XIV). 042 never calls notifications directly.

- **RefundIssued** — `{ refundId, paymentId, invoiceId, amountCents, kind, creditNoteRef }` (no PII).
- **SubscriptionRenewed** — `{ subscriptionId, invoiceId, newPeriodEnd }`.
- **PaymentFailed** — `{ subscriptionId, invoiceId, firstFailedAt, graceEndsAt }` → learner "payment failed,
  will retry" message (FR-007).
- **DunningStepTaken** — `{ subscriptionId, attemptsMade, nextRetryAt, outcome }` → per-retry learner message.
- **SubscriptionCanceled** — `{ subscriptionId, policy, effectiveAt, prorationCents? }`.
- **EntitlementRevoked** — `{ subscriptionId?, resourceId?, reason }` → consumed by 039's revoke path; never
  cross-tenant (FR-014).

Audit (append-only via the `AUDIT_RECORD` port, reuses 029's `audit_log`): `billing.refund.issued`,
`billing.subscription.renewed`, `billing.dunning.step`, `billing.subscription.canceled`,
`billing.entitlement.revoked` — each with `tenantId`, `resource`, `resourceId`, and non-PII metadata
(FR-016).

## Prisma models

```prisma
model Refund {
  id              String   @id @default(uuid(7)) @db.Uuid
  tenantId        String   @map("tenant_id") @db.Uuid
  paymentId       String   @map("payment_id") @db.Uuid
  invoiceId       String   @map("invoice_id") @db.Uuid
  refundIntentKey String   @map("refund_intent_key")
  amountCents     Int      @map("amount_cents")
  currency        String   @default("INR")
  kind            String   // full | partial
  reason          String?
  creditNoteRef   String?  @map("credit_note_ref")
  providerRef     String?  @map("provider_ref")
  actorId         String   @map("actor_id") @db.Uuid
  createdAt       DateTime @default(now()) @map("created_at")

  payment BillingPayment @relation(fields: [paymentId], references: [id])

  @@unique([tenantId, refundIntentKey])          // INV-R1 EXACTLY-ONCE
  @@index([tenantId, paymentId])                 // PaymentRefundSummary read
  @@map("refund")
}

model SubscriptionDunning {
  id             String    @id @default(uuid(7)) @db.Uuid
  tenantId       String    @map("tenant_id") @db.Uuid
  subscriptionId String    @map("subscription_id") @db.Uuid
  status         String    @default("dunning")   // dunning | recovered | exhausted
  firstFailedAt  DateTime  @map("first_failed_at")
  graceEndsAt    DateTime  @map("grace_ends_at")
  attemptsMade   Int       @default(0) @map("attempts_made")
  nextRetryAt    DateTime? @map("next_retry_at")
  lastError      String?   @map("last_error")
  recoveredAt    DateTime? @map("recovered_at")
  createdAt      DateTime  @default(now()) @map("created_at")
  updatedAt      DateTime  @updatedAt @map("updated_at")

  @@unique([tenantId, subscriptionId, status])   // one in-flight `dunning` cycle per subscription
  @@index([tenantId, status, nextRetryAt])        // due-row claim for the retry sweep
  @@map("subscription_dunning")
}

model BillingConfig {
  id                       String   @id @default(uuid(7)) @db.Uuid
  tenantId                 String   @unique @map("tenant_id") @db.Uuid
  graceDays                Int      @default(7) @map("grace_days")
  retryDaysOffsets         Int[]    @default([1, 3, 5]) @map("retry_days_offsets")
  defaultCancelPolicy      String   @default("end_of_period") @map("default_cancel_policy")
  selfServiceRefundEnabled Boolean  @default(false) @map("self_service_refund_enabled")
  cancelDayConsumed        Boolean  @default(true) @map("cancel_day_consumed")
  renewalLeadDays          Int      @default(1) @map("renewal_lead_days")
  createdAt                DateTime @default(now()) @map("created_at")
  updatedAt                DateTime @updatedAt @map("updated_at")

  @@map("billing_config")
}

// Additive extensions to 029's models (illustrative — applied as a migration on the existing tables):
// model BillingSubscription {
//   status             String    @default("active")   // active | past_due | canceled
//   currentPeriodStart DateTime  @map("current_period_start")
//   cancelAtPeriodEnd  Boolean   @default(false) @map("cancel_at_period_end")
//   canceledAt         DateTime? @map("canceled_at")
//   refunds            Refund[]?                       // via payment, for reporting
// }
// model BillingInvoice { kind String   // course | subscription | renewal }
// model BillingPayment { refunds Refund[] }
```

## Indexes & constraints

- `refund` — `@@unique([tenantId, refundIntentKey])` (INV-R1 exactly-once), `@@index([tenantId, paymentId])`
  (cumulative-refund summary + `GET …/refunds`).
- `subscription_dunning` — `@@unique([tenantId, subscriptionId, status])` (one active cycle per subscription),
  `@@index([tenantId, status, nextRetryAt])` (the due-retry `FOR UPDATE SKIP LOCKED` claim).
- `billing_config` — `@@unique([tenantId])` (one config per org).
- `billing_subscription` (existing) gains a `@@index([tenantId, status, currentPeriodEnd])` for the renewal/
  lapse due-row sweep.

## Migration notes

- One Prisma migration adds `refund`, `subscription_dunning`, `billing_config` and the additive columns on
  `billing_subscription` / `billing_invoice` (`status` enum widened, `current_period_start`,
  `cancel_at_period_end`, `canceled_at`, `kind` widened), plus the renewal-sweep index.
- `prisma/migrations-extra/append_only.sql` gains a `BEFORE UPDATE/DELETE` trigger on `refund` (money ledger
  is append-only, Art. IX) — mirroring the existing `audit_log`/`consent_record` triggers; `subscription_dunning`
  and `billing_config` stay mutable (operational state / config).
- No backfill required for `current_period_start` on existing subscriptions beyond defaulting it to the
  activation moment; existing rows keep `status='active'`. `BillingConfig` is lazily created with shipped
  defaults on first access per org.
