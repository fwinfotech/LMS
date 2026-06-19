# Tasks: Refunds, Renewals & Dunning

**Feature ID:** `042-refund-renewal-dunning` · plan: `specs/042-refund-renewal-dunning/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. All tasks unchecked — this slice is not
> built yet. Backend-only (extends 029's `apps/api/src/modules/billing` + new `apps/worker` modes); no
> frontend in this slice.

## Phase 1 — Setup
- [ ] T001 [setup] Extend the 029 `apps/api/src/modules/billing` module with `refund/`, `dunning/`,
  `renewal/`, `cancellation/`, and `config/` domain/application/infrastructure/presentation sub-areas, and
  add `billing.lifecycle.tokens.ts` (`REFUND_REPOSITORY`, `DUNNING_REPOSITORY`, `BILLING_CONFIG_REPOSITORY`,
  `CREDIT_NOTE_PORT`, `REVOKE_ENTITLEMENT_PORT`) alongside 029's existing billing tokens. [BILLING-LIFECYCLE]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `Refund` (`@@unique([tenantId, refundIntentKey])` INV-R1,
  `@@index([tenantId, paymentId])`), `SubscriptionDunning` (`@@unique([tenantId, subscriptionId, status])`,
  `@@index([tenantId, status, nextRetryAt])`), `BillingConfig` (`@@unique([tenantId])`) in
  `packages/database/prisma/schema.prisma`; extend 029's `BillingSubscription`
  (`status` active|past_due|canceled, `currentPeriodStart`, `cancelAtPeriodEnd`, `canceledAt`,
  `@@index([tenantId, status, currentPeriodEnd])`) and `BillingInvoice` (`kind` adds `renewal`); generate the
  migration; update the test-harness TRUNCATE list with `refund`, `subscription_dunning`, `billing_config`.
  [BILLING-LIFECYCLE]
- [ ] T011 [schema] Add a `BEFORE UPDATE/DELETE` append-only trigger on `refund` in
  `packages/database/prisma/migrations-extra/append_only.sql` (money ledger immutable, Art. IX), mirroring the
  existing `audit_log`/`consent_record` triggers; leave `subscription_dunning` and `billing_config` mutable.
  [BILLING-LIFECYCLE]
- [ ] T012 [test] Schema/invariant test in `apps/api/src/modules/billing/billing-lifecycle.schema.test.ts`:
  the `(tenantId, refundIntentKey)` unique rejects a second refund (P2002), the `refund` append-only trigger
  rejects UPDATE/DELETE, the `(tenantId, subscriptionId, status)` unique allows one in-flight `dunning` cycle,
  and `billing_config` is `@@unique([tenantId])`. [BILLING-LIFECYCLE]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value object `RefundAmount` in
  `apps/api/src/modules/billing/refund/domain/refund-amount.ts`: integer `amountCents ≥ 1`, derives
  `full` when it clears the remaining refundable balance else `partial`; rejects negative/zero/over-remaining.
  [BILLING-LIFECYCLE]
- [ ] T021 [test] Unit test `refund-amount.test.ts`: full vs partial derivation at the boundary, rejects
  amount ≤ 0 and amount > remaining. [BILLING-LIFECYCLE]
- [ ] T022 [domain] Pure helper `Proration` in
  `apps/api/src/modules/billing/cancellation/domain/proration.ts`:
  `proration(periodChargeCents, periodStart, periodEnd, cancelAt, tz, cancelDayConsumed)` =
  `periodCharge × (unusedFullDays ÷ totalDaysInPeriod)`, whole-calendar-day count in org `tz`, cancel day
  consumed per the toggle, rounded to the minor unit, clamped to `[0, periodChargeCents]` (FR-010).
  [BILLING-LIFECYCLE]
- [ ] T023 [test] Unit test `proration.test.ts`: clamp ≤ period charge, round to minor unit, cancel-day
  consumed vs not, zero on a fully-consumed period, never negative, day-count taken in the org timezone.
  [BILLING-LIFECYCLE]
- [ ] T024 [domain] Pure helper `DunningSchedule` in
  `apps/api/src/modules/billing/dunning/domain/dunning-schedule.ts`: from `BillingConfig`
  (`retryDaysOffsets`, `graceDays`) derive retry timestamps `firstFailedAt + offsetDays` and the terminal
  cancel at `firstFailedAt + graceDays` (default day 1/3/5 + day-7 cancel). [BILLING-LIFECYCLE]
- [ ] T025 [test] Unit test `dunning-schedule.test.ts`: derives day-1/3/5 retries and a day-7 cancel from the
  defaults, recomputes correctly under non-default offsets/grace. [BILLING-LIFECYCLE]
- [ ] T026 [domain] Ports + typed errors in `apps/api/src/modules/billing/billing-lifecycle.ports.ts`:
  `RefundRepository`, `DunningRepository`, `BillingConfigRepository`,
  `CreditNotePort.issueForRefund(refund) → creditNoteRef`,
  `RevokeEntitlementPort.revokeForResource(...)` / `revokeForSubscription(...)`; reuse 029's
  `ConflictError` (409 refund-exceeds-charge / not-settled / already-canceled), `ForbiddenError` (403
  learner-refund-attempt), `NotFoundError` (404). [BILLING-LIFECYCLE]
- [ ] T027 [test] Unit test `billing-lifecycle.ports.test.ts`: port interfaces and the typed-error →
  HTTP-status mapping (409/403/404/422) are asserted. [BILLING-LIFECYCLE]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `RefundService` in `apps/api/src/modules/billing/refund/application/refund.service.ts`:
  admin-only `refund` exactly-once on `refundIntentKey`, sums prior refunds and clamps cumulative ≤ original
  charge (`ConflictError` on over-refund, INV-R2), rejects non-settled payment (409), issues credit note via
  `CreditNotePort` (INV-R3), revokes entitlement via `RevokeEntitlementPort` only on a full one-course refund
  (INV-R7), writes audit `billing.refund.issued`, emits `RefundIssued`/`EntitlementRevoked`; returns the
  `PaymentRefundSummary` read model. `Clock`/`IdGenerator`/`AUDIT_RECORD` injected; no HTTP/SQL/Redis. [BILLING-LIFECYCLE]
- [ ] T031 [test] Unit test `refund.service.test.ts` (clock injected): full→revoke, partial→keep-access,
  cumulative clamp rejects over-refund, duplicate intent returns existing without a second credit note,
  non-admin rejected. [BILLING-LIFECYCLE]
- [ ] T032 [app] `RenewalService` in `apps/api/src/modules/billing/renewal/application/renewal.service.ts`:
  `sweepDue` claims subscriptions within `renewalLeadDays` of `currentPeriodEnd`, raises a `kind='renewal'`
  invoice, settles via 029's `BillingService.pay` keyed on `(subscriptionId, periodIndex)`, extends one period
  at-most-once (INV-R4), audits `billing.subscription.renewed`, emits `SubscriptionRenewed`. [BILLING-LIFECYCLE]
- [ ] T033 [test] Unit test `renewal.service.test.ts`: at-most-once extend per period under a re-run, raises
  exactly one renewal invoice, no extension on settlement failure. [BILLING-LIFECYCLE]
- [ ] T034 [app] `DunningService` in `apps/api/src/modules/billing/dunning/application/dunning.service.ts`:
  `recordFailure` → `past_due` + open `SubscriptionDunning` cycle (`graceEndsAt`, `nextRetryAt`) + emit
  `PaymentFailed`; `runRetry` re-settles via 029's `pay` keyed on `(subscriptionId, attemptIndex)`, on success
  `recover` → `active` and stops all further retries/messages (INV-R6), emits `DunningStepTaken`; `exhaust` at
  `graceEndsAt` cancels + revokes entitlement (INV-R5) and emits `SubscriptionCanceled`/`EntitlementRevoked`;
  audits `billing.dunning.step`. [BILLING-LIFECYCLE]
- [ ] T035 [test] Unit test `dunning.service.test.ts` (clock injected): failure→past_due+grace, retry success
  recovers and stops, all-fail exhausts→cancel+revoke only at grace end, recovery emits zero further messages.
  [BILLING-LIFECYCLE]
- [ ] T036 [app] `CancellationService` in
  `apps/api/src/modules/billing/cancellation/application/cancellation.service.ts`: `cancel` end-of-period
  default (no money; sets `cancelAtPeriodEnd`, access to `currentPeriodEnd`) vs immediate admin-only opt-in
  (proration via `Proration`, partial refund + credit note via `RefundService`/`CreditNotePort`, revoke at
  effective time); learner immediate-refund rejected unless `selfServiceRefundEnabled` (403); rejects
  already-canceled (409); audits `billing.subscription.canceled`, emits `SubscriptionCanceled`. [BILLING-LIFECYCLE]
- [ ] T037 [test] Unit test `cancellation.service.test.ts`: end-of-period moves no money & `prorationCents:0`,
  immediate prorates+refunds+revokes, learner immediate-refund 403 when self-service off, already-canceled 409.
  [BILLING-LIFECYCLE]
- [ ] T038 [app] `BillingConfigService` in
  `apps/api/src/modules/billing/config/application/billing-config.service.ts`: admin-only `get` (lazily
  creates the per-org row with shipped defaults) and `update` (validates ascending `retryDaysOffsets`,
  non-negative `graceDays`). [BILLING-LIFECYCLE]
- [ ] T039 [test] Unit test `billing-config.service.test.ts`: lazy-default creation, ascending-offsets/
  non-negative validation, non-admin rejected. [BILLING-LIFECYCLE]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaRefundRepository` in
  `apps/api/src/modules/billing/refund/infrastructure/prisma-refund.repository.ts`: `create` in a tx +
  `appendToOutbox(RefundIssued)`; catch P2002 on `(tenantId, refundIntentKey)` and return the existing refund
  flagged `duplicate` (INV-R1); `summaryForPayment` (sum refunds → `PaymentRefundSummary`); every query
  filters `tenantId` (INV-R8). [BILLING-LIFECYCLE]
- [ ] T041 [test] Integration test `refund.integration.test.ts` against local Postgres: exactly-once refund +
  credit note + revoke on a full course refund, partial refund leaves access, re-sent intent returns
  `duplicate` with no second refund/event, cross-tenant read sees nothing. [BILLING-LIFECYCLE]
- [ ] T042 [infra] `PrismaDunningRepository` in
  `apps/api/src/modules/billing/dunning/infrastructure/prisma-dunning.repository.ts`: open/transition cycle
  rows, and `claimDueRetries` via raw `FOR UPDATE SKIP LOCKED` over `@@index([tenantId, status, nextRetryAt])`
  (mirrors `OutboxRepository.claimBatch`); tenant-scoped. [BILLING-LIFECYCLE]
- [ ] T043 [test] Integration test `dunning.integration.test.ts`: past-due → day-1/3/5 retries →
  recover-stops vs exhaust-cancels, due-row `SKIP LOCKED` claim does not double-claim. [BILLING-LIFECYCLE]
- [ ] T044 [infra] `PrismaBillingConfigRepository` + the renewal/lapse `claimDueSubscriptions` raw
  `FOR UPDATE SKIP LOCKED` query in
  `apps/api/src/modules/billing/renewal/infrastructure/prisma-renewal.repository.ts` over
  `@@index([tenantId, status, currentPeriodEnd])`; tenant-scoped. [BILLING-LIFECYCLE]
- [ ] T045 [test] Integration test `renewal.integration.test.ts`: at-most-once renew per period under a
  replayed tick, due-row claim, raises a single `kind='renewal'` invoice + emits `SubscriptionRenewed`. [BILLING-LIFECYCLE]
- [ ] T046 [infra] Default port adapters: `NoopCreditNoteAdapter` (placeholder `creditNoteRef` until 038
  lands) in `apps/api/src/modules/billing/refund/infrastructure/noop-credit-note.adapter.ts`, and
  `EntitlementRevokeAdapter` delegating to 029 invoice-void / subscription-cancel until 039 lands in
  `apps/api/src/modules/billing/refund/infrastructure/entitlement-revoke.adapter.ts`; both registered at
  `onModuleInit` preferring the real 038/039 providers when present (research D8). [BILLING-LIFECYCLE]
- [ ] T047 [test] Integration test `billing-lifecycle.adapters.integration.test.ts`: the Noop credit-note
  records a placeholder ref, the default revoke voids the 029 invoice so the derived entitlement check denies.
  [BILLING-LIFECYCLE]
- [ ] T048 [infra] BullMQ queues `billing.renewal`, `billing.dunning`, `billing.lapse` with bounded `attempts`
  + `removeOnFail: false` (DLQ) and a `Scheduler` worker mode anchoring daily ticks via `nextTick`/
  `isTickMissed(expectedAt, now, tolerance)` in `apps/worker/src/billing-lifecycle/`; each per-entity effect
  wrapped in `runOnce(messageId, '<handler>', …)` (INV-R10). [BILLING-LIFECYCLE]
- [ ] T049 [test] Integration test `apps/worker/src/billing-lifecycle/billing-lifecycle.worker.test.ts`:
  replayed tick is a no-op (0 double-charge/refund/revoke), exhausted retry lands in the DLQ, a missed tick
  raises exactly one alarm. [BILLING-LIFECYCLE]

## Phase 6 — Presentation
- [ ] T050 [api] `BillingLifecycleController` (`@Controller({ path: 'billing', version: '1' })`,
  `@UseGuards(JwtAuthGuard)`, tag `billing`) in
  `apps/api/src/modules/billing/presentation/billing-lifecycle.controller.ts`:
  `POST /v1/billing/payments/:paymentId/refund` (`Idempotency-Key`→`refundIntentKey` required, admin-only,
  201, `duplicate` flag), `GET /v1/billing/payments/:paymentId/refunds` (owner/admin),
  `POST /v1/billing/subscriptions/:subscriptionId/cancel` (`Idempotency-Key` on the immediate-refunding
  variant), `GET /v1/billing/config` + `PUT /v1/billing/config` (admin); DTOs `RefundDto`/`CancelDto`/
  `BillingConfigDto` validated by `ValidationPipe` (whitelist); never logs card/provider secrets; OpenAPI 3.1
  emit + `@repo/api-client` regen. [BILLING-LIFECYCLE]
- [ ] T051 [test] Contract/e2e test `billing-lifecycle.controller.test.ts`: refund 201 + duplicate replay,
  learner-refund 403, refund-exceeds-charge 409, not-settled 409, immediate-cancel-without-self-service 403,
  already-canceled 409, 404 cross-org, config 200/422; verified against the shared OpenAPI emit. [BILLING-LIFECYCLE]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] Register the lifecycle providers in 029's `BillingModule`: provide `RefundService`/
  `RenewalService`/`DunningService`/`CancellationService`/`BillingConfigService`, bind `REFUND_REPOSITORY`/
  `DUNNING_REPOSITORY`/`BILLING_CONFIG_REPOSITORY` to the Prisma repos, bind `CREDIT_NOTE_PORT`/
  `REVOKE_ENTITLEMENT_PORT` to the 038/039 providers when registered else the default adapters
  (`onModuleInit`), reuse 029's `BillingService.pay` for renewal/dunning settlement, and register the worker
  `billing.renewal`/`billing.dunning`/`billing.lapse` modes; confirm 033's `NotificationOutboxSubscriber`
  remains the single subscriber for the emitted events (Art. XIV — 042 emits only). [BILLING-LIFECYCLE]

## Phase 8 — Frontend
- [ ] (none) No frontend in this slice — the admin refund/dunning console and the learner
  "manage / cancel subscription" screen land in the web/admin surfaces over the regenerated `@repo/api-client`
  as a follow-up (plan: Frontend "none in this slice"). [BILLING-LIFECYCLE]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
> Proven by `apps/api/src/modules/billing/refund-renewal.invariant.test.ts`.
- [ ] INV-R1 AT-MOST-ONE-REFUND-PER-INTENT: at most one `Refund` per `(tenantId, refundIntentKey)` (DB unique
  + P2002→duplicate); a redelivered request never issues a second refund or credit note (FR-004, SC-001).
- [ ] INV-R2 CUMULATIVE-REFUND-BOUNDED: the sum of a payment's refunds never exceeds the original charge; an
  over-refund is rejected with `ConflictError` (409) and nothing is written (FR-001, SC-001).
- [ ] INV-R3 CREDIT-NOTE-PARITY: exactly one credit note per refund, for exactly the refunded amount/currency,
  linked to the original bill (FR-003, SC-001).
- [ ] INV-R4 RENEW-AT-MOST-ONCE: a subscription is billed and extended at most once per period regardless of
  how many times the renewal tick runs (period-keyed `runOnce` + 029's at-most-once `pay`) (FR-005, SC-003).
- [ ] INV-R5 ACCESS-TRACKS-STATE: entitlement is live only while `active` (or within grace) and revoked
  exactly when canceled, fully refunded, or the period lapses without renewal; dunning revocation fires only
  after the bounded schedule is exhausted (FR-008/014, SC-002/004).
- [ ] INV-R6 RECOVERY-STOPS-DUNNING: once any retry succeeds the cycle is `recovered`, the subscription is
  `active`, and zero further retries or dunning messages are emitted (FR-008, SC-004).
- [ ] INV-R7 PARTIAL-REFUND-KEEPS-ACCESS: a partial refund that does not end the purchase leaves entitlement
  intact; only a full course refund revokes (FR-002, SC-002).
- [ ] INV-R8 TENANT-ISOLATION: every refund/credit-note/renewal/dunning/cancel/proration read/write filters by
  `tenantId`; no money is read, refunded, revoked, or notified across orgs (FR-015, SC-008).
- [ ] INV-R9 NO-RAW-SECRETS: only `providerRef` is retained on a refund; no card/instrument secret is stored
  or logged when retrying a charge or refunding (FR-017, SC-009).
- [ ] INV-R10 JOB-IDEMPOTENCE: every money-lifecycle tick is safe under re-run/redelivery via `runOnce`;
  exhausted work routes to the DLQ, never lost or retried forever (FR-011/012, SC-006).
