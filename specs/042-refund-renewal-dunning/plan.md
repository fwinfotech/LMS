# Implementation Plan: Refunds, Renewals & Dunning

**Feature ID:** `042-refund-renewal-dunning`
**Inputs:** `speckit-prompts/042-refund-renewal-dunning/plan.md` · spec: `specs/042-refund-renewal-dunning/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(Admin refund/billing-lifecycle UI and the
  learner "manage subscription / cancel" UI land in the web/admin surfaces over `@repo/api-client`; this
  slice is backend only — `apps/api` + `apps/worker`.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`, class-validator +
  `ValidationPipe` (whitelist/forbidNonWhitelisted); `@repo/shared-kernel` (`Clock`, `IdGenerator`,
  `AuditRecordPort` via the `AUDIT_RECORD` token, typed errors `ConflictError`/`ForbiddenError`/
  `NotFoundError`, `DomainEvent`); `@repo/jobs` (the transactional outbox `appendToOutbox` +
  `OutboxRepository`/`OutboxDispatcher`, the effectively-once `runOnce` over `ProcessedMessage`, the
  `BullJobQueue`/`createWorker` queue + DLQ via `removeOnFail: false`, and `isTickMissed`/`nextTick` for the
  missed-tick alarm). Extends **029**'s `BillingService` (`pay`, `checkoutSubscription`) and
  `BillingEntitlementService` and its `BillingPayment`/`BillingInvoice`/`BillingSubscription` models;
  consumes **038**'s `CreditNotePort` (GST credit-note issuance over the org `TaxProfile`/`CRN` series);
  consumes **039**'s `EntitlementGrant` revoke path (`RevokeEntitlementPort`) for access withdrawal; emits
  outbox events consumed by **033**'s single `NotificationOutboxSubscriber` for dunning/renewal messages.
  *(inferred: 038/039 ship the credit-note and explicit-entitlement-grant slices this depends on; until they
  land, 042 binds default port adapters — a `NoopCreditNoteAdapter` and a revoke that calls 029's
  invoice/subscription voids — see research D8.)*
- **Storage:** PostgreSQL — new Prisma models `Refund` (unique `(tenantId, refundIntentKey)` for
  exactly-once), `SubscriptionDunning` (one in-flight cycle per subscription), `BillingConfig` (per-org
  dunning/cancellation/proration settings), and extensions to 029's `BillingSubscription`
  (`status` gains `past_due`/`canceled`, `cancelAtPeriodEnd`, `canceledAt`, `currentPeriodStart`) and
  `BillingInvoice` (`kind` gains `renewal`). Reuse 003's `OutboxEvent` + `ProcessedMessage`. Raw SQL only for
  the renewal-sweep and dunning-retry due-row claim via `FOR UPDATE SKIP LOCKED` (mirrors
  `OutboxRepository.claimBatch`); cumulative-refunded and proration math are integer-cent computations in the
  domain.
- **Testing:** Vitest — unit (`proration` whole-calendar-day rule: clamp ≤ period charge, round to minor unit,
  cancel-day-consumed toggle; cumulative-refund ≤ original-charge clamp; dunning schedule day-1/3/5 + day-7
  cancel derivation), integration (`refund.integration.test.ts`: exactly-once refund + credit-note + revoke on
  full course refund, partial refund leaves access; `renewal.integration.test.ts`: at-most-once renew per
  period; `dunning.integration.test.ts`: past-due → retries → recover-stops vs exhaust-cancels; missed-tick +
  DLQ), invariants-gate (`refund-renewal.invariant.test.ts`: at-most-one-refund-per-intent,
  cumulative-refund ≤ original, at-most-once renew/extend, access revoked only after schedule exhausted, no
  cross-tenant refund/revoke/notify). Clock injected for deterministic scheduling. Contract coverage via the
  shared OpenAPI emit + `@repo/api-client` regen.
- **Target Platform:** api (`modules/billing` extended — refund + cancel routes + `BillingConfig` admin) **and**
  worker (new `billing.renewal`, `billing.dunning`, `billing.lapse` scheduler/queue modes). No new app shell.
- **Project Type:** SpecKit "Web application" structure; backend-only contribution across `apps/api` and
  `apps/worker` (+ the shared Prisma schema in `packages/database`).
- **Performance Goals:** refund issued + credit-note + revoke acknowledged p95 < 500ms; renewal-sweep tick
  processes a due batch off the request path (no API blocking, Art. VII); a recovered retry returns the
  subscription to active and stops further dunning within the next tick; entitlement reflects a full refund /
  cancel on commit.
- **Constraints:** tenant isolation (IV) on every refund/credit-note/renewal/dunning/cancel/proration query —
  never read, refund, revoke, or notify across orgs (FR-015, SC-008); resource-scoped authz (V) — refunds and
  money-lifecycle administration are admin-only via `PolicyService.canManageMembers`, a learner may cancel
  **their own** subscription (end-of-period) but may not issue/auto-trigger a refund (FR-009/FR-018); no raw
  payment-instrument secrets stored/logged — only an optional `providerRef`, as 029 already captures (FR-017,
  SC-009); exactly-once money under retry/redelivery (II/VII) — refund on the `(tenantId, refundIntentKey)`
  unique constraint, renewal/dunning/lapse jobs wrapped in `runOnce`; jobs idempotent + retry-safe with DLQ +
  missed-tick alarm (VII, FR-011/012/013); state changes via the outbox with a single subscriber (XIV) —
  042 emits events, 033 delivers messages; typed errors (X) — 403 forbidden/consent, 409 invalid-state
  (refund-exceeds-charge / already-canceled / not-settled), 422 validation, 404 missing invoice/payment/
  subscription; `Idempotency-Key` on the refund and immediate-cancel POSTs (X); `/v1` (X); append-only audit on
  every sensitive action (II/IX); INR default + org timezone for proration day-count (XV). No net-new learner
  PII beyond 029, so no additional consent gate; a learner self-service refund window is off by default
  (fail-closed on money movement).
- **Scale/Scope:** thousands of active subscriptions per org renewing on rolling daily ticks; tens of thousands
  of payments and a long tail of refunds; dunning cycles bounded at 3 retries over a 7-day grace window;
  renewal/dunning sweeps run as periodic worker ticks claiming due batches.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Exactly-once money lives in the domain — refund on the
      `(tenantId, refundIntentKey)` unique constraint (mirrors 029's `(tenantId, idempotencyKey)`), renewal/
      dunning/lapse ticks wrapped in `runOnce` over `ProcessedMessage` (II/VII); use cases are pure (the
      `RefundService`/`RenewalService`/`DunningService` hold no HTTP/SQL beyond the Prisma client and no
      Redis — Art. III/XII); every query carries `tenantId` (IV); refunds/lifecycle admin-only, learner
      self-cancel only (V); only `providerRef` retained, never card data (V); state changes flow through the
      003 outbox and 033 is the single subscriber for the messages (XIV); cancellation/refund money is
      fail-closed by default (no auto mid-period refund, no self-service refund window) (V/VI posture); typed
      errors + `Idempotency-Key` on the non-idempotent POSTs + `/v1` (X); Prisma for CRUD/tx, raw SQL only for
      the due-row `SKIP LOCKED` claim (IX); append-only audit on every sensitive action (II/IX).
- [x] Gate 2 (post-design): re-checked. The headline safety properties — at-most-one refund per intent,
      cumulative refund ≤ original charge, at-most-once renew/extend per period, access revoked only after the
      bounded schedule is exhausted, and no cross-tenant money movement — are proven by
      `refund-renewal.invariant.test.ts` in `test:invariants:gate` (hard gate, Art. XXI). All new models carry
      `tenant_id` with tenant-aware indexes (IV); `Refund` is treated as money-ledger (immutable once written,
      append-only via migrations-extra) while `SubscriptionDunning` is mutable operational state (status
      machine) and `BillingConfig` is mutable per-org config — so the append-only trigger attaches only to
      `refund` and the existing `audit_log` (IX). Deviations (credit-note + entitlement-revoke behind ports
      with default adapters until 038/039 land; renewal billed against the existing payment rail, no live PSP
      auto-charge SDK; org-timezone proration without a full holiday calendar) are scope reductions recorded in
      Complexity Tracking, not constitution violations.

Compliance notes:
- **Art. VII (idempotent/retry-safe):** every money-lifecycle tick (`RenewSubscriptions`, `RunDunningRetry`,
  `LapsePeriod`, `ReconcileRefund`) wraps its per-subscription/per-refund effect in `runOnce(messageId,
  '<handler>', …)`; the renewal/dunning queues run on BullMQ with bounded `attempts` + `removeOnFail: false`
  DLQ; a missed or late sweep raises one alarm via `isTickMissed(expectedAt, now, tolerance)`.
- **Art. XIV (single subscriber owner):** 042 emits `RefundIssued`, `SubscriptionRenewed`, `PaymentFailed`,
  `DunningStepTaken`, `SubscriptionCanceled`, `EntitlementRevoked` to the outbox; 033's
  `NotificationOutboxSubscriber` is the single owner that turns dunning/renewal events into learner messages.
  042 never calls `NotificationsService.notify()` directly.
- **Art. V (no money on fail-open):** end-of-period cancel is the default and moves no money; immediate cancel
  with a prorated refund is an explicit admin-only opt-in; the learner self-service refund window defaults off.

## Design notes

- **data-model.md:** new aggregates `Refund` (amount/currency, `refundIntentKey`, `reason`, `kind`
  full|partial, `creditNoteRef`, `providerRef?`, link to `BillingPayment`/`BillingInvoice`; cumulative ≤
  original charge), `SubscriptionDunning` (status machine `dunning → recovered | exhausted`, `attemptsMade`,
  `nextRetryAt`, `graceEndsAt`, `firstFailedAt`), `BillingConfig` (per-org `graceDays`=7, `retryDaysOffsets`=
  [1,3,5], `cancelDayConsumed`=true, `defaultCancelPolicy`=end_of_period, `selfServiceRefundEnabled`=false).
  Extends 029's `BillingSubscription` (`past_due`/`canceled` states, `cancelAtPeriodEnd`, `canceledAt`,
  `currentPeriodStart`) and `BillingInvoice` (`kind='renewal'`). Value objects `RefundAmount`, `Proration`
  (whole-calendar-day fraction), `DunningSchedule`. Invariants: at-most-one refund per
  `(tenant, refundIntentKey)`; cumulative refunded ≤ original charge; at-most-once renew/extend per period;
  entitlement live only while active/in-grace; revoked only after schedule exhausted. Events listed below.
  Migration adds three tables + the subscription/invoice column extensions; the `refund` table gets an
  append-only trigger in `migrations-extra`.
- **contracts/:** REST under `/v1/billing` — `POST /payments/:paymentId/refund` (`Idempotency-Key` required;
  admin-only; full/partial; 409 refund-exceeds-charge / 409 not-settled, 422, 404), `GET /payments/:paymentId/
  refunds`, `POST /subscriptions/:subscriptionId/cancel` (learner self end-of-period **or** admin immediate-
  with-proration; `Idempotency-Key` on the immediate-refunding variant; 403 learner-refund-attempt, 409
  already-canceled), `GET /billing/config` + `PUT /billing/config` (admin). Internal (non-HTTP): the renewal/
  dunning/lapse scheduler ticks, the `billing.renewal`/`billing.dunning` BullMQ queues, and the
  `CreditNotePort`/`RevokeEntitlementPort` it calls. OpenAPI 3.1; `@repo/api-client` regenerated.
- **application:** `RefundService` (`refund` exactly-once on `refundIntentKey`, clamp cumulative ≤ original,
  issue credit note via `CreditNotePort`, revoke entitlement via `RevokeEntitlementPort` on full course
  refund, audit, emit `RefundIssued`/`EntitlementRevoked`), `RenewalService` (`sweepDue` claims due subs,
  raises a renewal invoice, settles via 029's `BillingService.pay`, extends one period at-most-once),
  `DunningService` (`recordFailure` → past_due + schedule, `runRetry` re-settles, `recover` → active + stop,
  `exhaust` → cancel + revoke at grace end), `CancellationService` (`cancel` end-of-period default vs
  immediate-with-proration admin opt-in), and `BillingConfigService`. `Clock`/`IdGenerator`/`AuditRecordPort`
  injected; no HTTP/SQL/Redis in the use cases (Art. III).
- **infrastructure:** Prisma repos for `Refund`/`SubscriptionDunning`/`BillingConfig`; the
  `(tenantId, refundIntentKey)` unique constraint with a P2002 catch returning the existing refund as
  `duplicate`; the renewal/dunning due-row `FOR UPDATE SKIP LOCKED` claim; BullMQ queues `billing.renewal`,
  `billing.dunning`, `billing.lapse` (bounded `attempts`, `removeOnFail: false` DLQ); a `Scheduler` worker
  mode anchoring daily ticks with `nextTick`/`isTickMissed`; adapters `CreditNoteAdapter` (binds 038's
  `CreditNotePort`, default `NoopCreditNoteAdapter` until 038 lands) and `EntitlementRevokeAdapter` (binds
  039's revoke, default delegates to 029 invoice-void/subscription-cancel). Outbox writes via `appendToOutbox`
  inside the money transaction.
- **presentation:** thin controllers extending the 029 `BillingController` surface (or a sibling
  `BillingLifecycleController` under `@Controller({ path: 'billing', version: '1' })`,
  `@UseGuards(JwtAuthGuard)`, tag `billing`); DTOs (`RefundDto`, `CancelDto`, `BillingConfigDto`) validated by
  `ValidationPipe` (whitelist); `Idempotency-Key` enforced on the refund and immediate-cancel POSTs; never
  logs card data/provider secrets.
- **frontend:** **none in this slice.** Admin refund + dunning console and the learner "manage / cancel
  subscription" screen land in the web/admin surfaces over `@repo/api-client` via TanStack Query (follow-up),
  with INR-aware proration amounts and org-timezone period dates.
- **observability:** spans on refund, renewal-sweep tick, dunning-retry tick, cancel; SLO signals
  refund-success/failure rate, renewal-sweep lag + missed-tick, dunning-retry success/exhaust counts, DLQ
  depth, entitlement-revoke latency. Log fields limited to `tenantId`/`subscriptionId`/`invoiceId`/`refundId`/
  `providerRef` — never card data, tokens, or PII.
- **quickstart.md:** seed an org + subscription (029), issue a full refund and confirm one refund + one credit
  note + revoked access (re-send the same intent → duplicate, no second refund), partially refund and confirm
  access intact, run a renewal sweep (at-most-once extend), fail a renewal and walk the day-1/3/5 dunning
  retries (recover-stops vs exhaust-cancels), cancel end-of-period vs immediate-with-proration, and confirm
  tenant isolation + DLQ + missed-tick alarm.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Credit-note issuance and entitlement-revoke are consumed behind `CreditNotePort`/`RevokeEntitlementPort` with default adapters (`NoopCreditNoteAdapter`; revoke delegating to 029 invoice-void/subscription-cancel) until 038/039 are merged | 042's headline correctness (exactly-once refund, bounded dunning, at-most-once renewal) must be buildable and gate-green independently of 038/039's merge order; the ports keep the layering inverted (Art. XII) so the real adapters drop in without touching 042's use cases | Hard-coding direct calls into 038/039 internals would couple 042 to their merge order and invert the dependency; building a duplicate GST/credit-note engine here would fork tax logic that 038 owns |
| Refund exactly-once via the `(tenantId, refundIntentKey)` unique constraint (no Redis Idempotency-Key store) | Mirrors 029's proven exactly-once money pattern — the unique constraint is the durable source of truth for no-double-refund and survives restarts; the refund-intent key doubles as the idempotency key | A Redis dedup window alone is not the system of record for money and can lose its window; kept as a possible follow-up layered on top, not in place of, the constraint |
| Renewal settles against 029's existing `BillingService.pay` rail (manual/admin settlement path + provider webhook via 028); no live PSP auto-charge SDK is wired | 029 deliberately ships no live payment-provider SDK; the renewal job raises the next invoice and drives the same exactly-once settlement, with the actual charge confirmed via the 028 inbound webhook — keeping the money path identical to first-purchase | Wiring a concrete PSP auto-charge SDK now would couple the slice to credentials/SDKs not provisioned and is orthogonal to proving at-most-once renewal/extend |
| Proration uses the whole-calendar-day fraction in the org timezone with only the cancel-day-consumed toggle configurable; no holiday/working-day calendar | The spec's Clarifications fix this single deterministic rule (FR-010); a day-count rule is reproducible and audit-defensible | A working-day/holiday-aware proration adds a calendar dependency with no consumer and breaks reproducibility |
| Dunning defaults (7-day grace, retries on day 1/3/5, day-7 cancel) are per-org `BillingConfig` with these shipped values; no per-plan or per-subscriber override | The spec's Clarifications fix the schedule as per-org config with these defaults (FR-006); per-plan overrides have no consumer in this release | A per-plan/per-subscriber dunning policy aggregate adds a config surface no caller uses yet; deferred |
| No frontend in this slice (admin refund/dunning console + learner cancel UI deferred to web/admin surfaces) | This slice delivers the money-lifecycle backend + jobs; the UI consumes the regenerated client later | Building UI here would couple the backend slice to a surface not yet scoped and duplicate work 030/admin own |
