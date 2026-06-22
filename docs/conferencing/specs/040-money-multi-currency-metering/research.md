# Phase 0 Research: Monetization Depth (040)

The four jobs — multi-currency pricing, server-authoritative usage metering, a per-tenant COGS
read-model, and dunning + coupons — are added on the established 015/024 billing seams. Every design
decision below is grounded in the merged code under `apps/api/src/billing/*`, the schema models, and
the `money-metering.e2e.spec.ts` invariants. The governing constraint is the orchestrator's
build-order rule: this feature **EXTENDS** the existing `BillingModule` in place and does NOT rebuild
plans, subscriptions, invoices, the payment-processor port, or the webhook pipeline.

Conventions reused from the scaffold (so we do not rediscover them):

- The **invoice issuer** is the single non-request-scoped write seam shared by the webhook + the
  trial/period sweepers; it writes inside the caller's `tx` with an explicit `organizationId`. Money
  is integer minor units; the 024 GST split already rides on the three callers' `include: { plan:
  true }`.
- **Server-authoritative firing:** `@Cron` sweepers are env-flagged and disabled under
  `NODE_ENV=test` (the AppModule gates `ScheduleModule.forRoot()`); every sweep is covered by DIRECT
  invocation in its spec (the 015 trial / 018 analytics precedent).
- **Audit emission:** typed `*-events.ts` constructors + a `*_ACTIONS` registry in
  `@repo/shared/src/audit.ts`; `AuditRecorder.KNOWN_ACTIONS` spreads `BILLING_ACTIONS` so new actions
  auto-register. The write joins the SAME transaction as the state change (no unaudited path).
- **Authorization:** global `AuthGuard` → `PermissionsGuard` (`@RequirePermission` against
  `ROLE_PERMISSIONS`, `@OrgScoped` binds `:orgId`). Default-deny is the mechanism; the Auditor is
  read-only because nothing it holds is in `MUTATING_PERMISSIONS`.

---

## R1 — Extend BillingModule in place, no new module — resolves the structure question

**Decision.** Add the metering/COGS/dunning/coupon providers + the two controllers directly under
`apps/api/src/billing/` and register them in the existing `billing.module.ts` (`MeteredUsageRecorder`,
`UsageMeterSweeper`, `CogsRefreshSweeper`, `DunningService`, `DunningSweeper`, `CouponsService` +
`CouponDiscountResolver`, `CouponsController`, `BillingUsageController`, `BillingUsageService`;
`seedBillingCost` in `onModuleInit`). No new Nest module.

**Rationale.** The 024 GST feature already extended 015 in place with no new module; the new
capabilities are all on the established billing seams (the issuer, the webhook pipeline, the plan/
invoice models). A new module would fork the commercial domain and duplicate wiring.

**Alternatives rejected.** A standalone `MeteringModule` — rejected: it would have to import the
billing internals (the issuer, the webhook service) and re-export back, creating a cycle and a second
home for the same domain.

---

## R2 — Read source tables via the GLOBAL Prisma client, never import media/recording/transcription
modules — resolves the metering cross-table question

**Decision.** `UsageMeterSweeper` injects the global `PRISMA` client and computes the three meters
directly from existing persisted rows:

- `SFU_PARTICIPANT_MINUTES` = sum of completed `ParticipantMediaState` presence minutes
  (`joinedAt → leftAt|droppedAt`), bucketed by the presence-end UTC month;
- `RECORDING_GB_STORED` = `FINALIZED Recording.sizeBytes × 1e6 / BYTES_PER_GIB` micro-GiB, bucketed
  by the stop month;
- `AI_TRANSCRIPTION_TOKENS` = a flat **proxy** count per `FINALIZED AiTranscriptionSession` (1000
  tokens) until 033 persists real counts.

It imports NO media/recording/transcription Nest module.

**Rationale.** The 018 analytics-fact compute set the precedent: a derived read-model reads source
tables cross-domain via the global client with an explicit `organizationId` filter, staying
cycle-free. Importing the owning modules would couple the billing module to the whole meeting/media
graph and risk a DI cycle.

**Alternatives rejected.** (a) Injecting the media/recording/transcription services — rejected:
cycle + coupling. (b) Live per-second SFU telemetry / real AI token counts — deferred: the meter +
COGS attribution are real now; the live telemetry and the post-033 token count are flagged
follow-ups behind this same recorder seam (no interface change).

---

## R3 — Append-only, idempotent metering with a watermark — resolves the no-double-count guarantee

**Decision.** Each metered counter is one append-only `MeteredUsage` row keyed
`(organizationId, meter, periodKey, sourceRef)`, written only through `MeteredUsageRecorder.record`,
which catches P2002 and returns `false` (no-op) on a duplicate. The sweep computes a deterministic
per-run `sourceRef = meter@<ranAt ISO>`; it claims orgs with source activity in the window
`(watermark, ranAt]` using `FOR UPDATE SKIP LOCKED`, so overlapping ticks never double-handle and a
missed run is reconciled by the next (it re-claims everything past the watermark). The DB trigger
refuses any UPDATE/DELETE.

**Rationale.** Article X (server-authoritative, watermark-bounded, `SKIP LOCKED`) + Article XII
(idempotency key, safe retry). The append-only DB trigger makes "a correction is a new row, never an
edit" a hard invariant rather than a convention. The `money-metering.e2e.spec.ts`
**METERING-APPEND-ONLY + IDEMPOTENT** block proves: re-recording the same key is a no-op (the first
value survives), a new `sourceRef` is a new row, and a raw UPDATE/DELETE is refused (SC-001).

**Alternatives rejected.** (a) An upsert that overwrites the quantity — rejected: it would let a
re-run silently change a recorded fact; append-only + sum-on-read is tamper-evident. (b) A delete +
re-insert correction — rejected by the append-only trigger.

---

## R4 — COGS as a derived read-model that reads facts only — resolves the cost-attribution question

**Decision.** `CogsRefreshSweeper.refreshCogs()` reads `MeteredUsage` **facts only** (it `groupBy`s
the metered rows; it never touches `ParticipantMediaState`/`Recording`/`AiTranscriptionSession`),
attributes `costMinor = round(quantityMicro × CostRate.unitCostMicro / 1e12)` (integer half-up via
BigInt), and **upserts** `CogsDailyFact` on `(organizationId, bucketDate, meter)`. Small-cohort
suppression is N/A. The read view exposes exactly `{ bucketDate, meter, quantityMicro, costMinor }`.

**Rationale.** Mirrors the 018 `AnalyticsDailyFact` + @Cron-refresh + facts-only-read pattern (FR-005:
reads hit facts, never the hot tables). Upsert-on-key makes the refresh idempotent (a re-run yields
identical rows). COGS is the org's own cost (not a cross-cohort aggregate), so the analytics
`k`-anonymity suppression does not apply. The **COGS-CONTENT-FREE + TENANT-ISOLATED** test asserts the
fact carries only counts/costs, the read serialization contains no PII, and a re-run is unchanged.

**Alternatives rejected.** (a) Reading the hot source tables on the read path — rejected (FR-005:
read-models hit facts only, protects the hot tables). (b) An append-only COGS ledger — rejected: COGS
is a derived recompute, not evidence; upsert-on-key is the idempotent recompute, and the underlying
evidence (`MeteredUsage`) is already append-only.

---

## R5 — Dunning exactly-once on the webhook ledger + a guarded sweeper — resolves FR-006

**Decision.** `DunningService` (non-request-scoped) writes inside the webhook's exactly-once
transaction. A `PAYMENT_FAILED` calls `openOnFailure`, which CREATEs a `RETRYING` schedule on the
`@@unique([subscriptionId, status])` — a replayed open is a caught-P2002 no-op (one schedule per
failure). A `PAYMENT_SUCCEEDED` calls `recoverOnSuccess` (guarded `RETRYING → RECOVERED`).
`DunningSweeper.sweep()` claims due `RETRYING` rows `FOR UPDATE SKIP LOCKED` and **guarded**-advances
each via `updateMany(where: { id, status: RETRYING, attempt: <current> })` (exactly-once per attempt
under duplicate ticks): advance + push the exponential backoff, or — at the ceiling — `EXHAUSTED` +
lapse the subscription (`LAPSED`). Wired into `webhooks.service.ts` `applyEffect` at the
`PAYMENT_FAILED`/`PAYMENT_SUCCEEDED` cases inside the same tx.

**Rationale.** The webhook's `ProcessedWebhookEvent` ledger already guarantees the whole apply runs at
most once; layering the schedule's `@@unique` + the sweeper's guarded update gives exactly-once at
both the open and the advance. Backoff/exhaust is server-decided and bucketed (`nextAttemptAt`) per
Article X. The **DUNNING-EXACTLY-ONCE** block proves: one schedule per failure across a replayed
`PAYMENT_FAILED` (SC-003); exactly one advance per due run (a duplicate tick at the same instant does
not double-advance); exhaust → terminal + subscription `LAPSED`; recover frees the slot for a fresh
schedule.

**Alternatives rejected.** (a) A best-effort post-commit dunning open — rejected: a crash between
commit and open leaves an unscheduled failure; the in-tx open is exactly-once. (b) An unguarded
attempt counter — rejected: concurrent ticks would double-advance.

---

## R6 — Two coupon providers: a request-scoped service + a non-request-scoped resolver — resolves the
issuer-coupling problem

**Decision.** Split coupons into two providers in `coupons.service.ts`:

- `CouponsService` (request-scoped reads via the tenant client; the redeem write in a raw `tx`) backs
  the `CouponsController` — catalog, redemptions, redeem.
- `CouponDiscountResolver` (NOT request-scoped) is what the `InvoiceIssuer` injects to price the
  discount line in-tx, scoping by an explicit `organizationId`.

The issuer never depends on the request-scoped service.

**Rationale.** The issuer is a singleton called from the webhook + sweepers OUTSIDE any HTTP request.
If it injected a request-scoped provider it would itself become request-scoped and break the
webhook/sweeper paths (no request context). Keeping the resolver separate is the same discipline the
GstInvoicingService / credit-notes split already uses.

**Alternatives rejected.** (a) One request-scoped coupon service injected everywhere — rejected:
would make the issuer request-scoped. (b) Resolving the discount on the controller and threading it
into the issuer — rejected: the issuer is the single write seam; the discount must be priced where
the invoice is composed (so the webhook/sweeper-issued invoices also discount).

---

## R7 — Multi-currency as per-currency price LOOKUP, FX out — resolves FR-001/FR-002

**Decision.** The invoice currency = the subscription plan's `currency` (absent plan ⇒ the env
`BILLING_CURRENCY` default — the pre-040 behavior). The issuer resolves the per-line price from
`Plan.pricesByCurrency[currency]` when present, else falls back to the plan's base
`perSeatPriceMinor`/`flatPriceMinor`. A redeemed-and-active coupon discounts the subtotal pre-tax
(pro-rated across lines so the 024 split still reconciles); tax is on the post-discount base. The
reconcile invariant is `subtotal − discount + tax = total` in any currency.
`SUPPORTED_BILLING_CURRENCIES` (default `INR,USD,EUR,GBP`) bounds the accepted set.

**Rationale.** The standing decision is per-currency pricing, not conversion — FX is OUT. A lookup
table on the existing `Plan` keeps existing INR rows untouched (`pricesByCurrency = null` ⇒ base
prices). The **MULTI-CURRENCY-RECONCILE** block proves a USD invoice carries USD + reconciles, an INR
invoice still produces the 024 CGST/SGST/IGST split that reconciles, and a coupon-discounted invoice
still reconciles (SC-002).

**Alternatives rejected.** (a) An FX engine converting a base price — rejected (out of scope; the
spec mandates per-currency, not converted). (b) A separate per-currency plan row — rejected: a JSON
price table on the existing plan avoids a catalog fork and a migration of subscriptions.

---

## R8 — Reuse `billing:read` / `billing:manage`, no rbac change — resolves the authorization question

**Decision.** Every 040 surface reuses the existing billing permissions: reads (usage, COGS, dunning,
coupon catalog + redemptions) under `billing:read` (Owner/Admin/Auditor); the coupon redeem under
`billing:manage` (Owner; mutating + privileged + MFA-gated). No new permission, no rbac change.

**Rationale.** Article VI/XI: one authorization model. `billing:read` is never in
`MUTATING_PERMISSIONS`, so the Auditor-read-only invariant carries through for free — an Auditor reads
usage/COGS/dunning + the catalog but cannot redeem. The **DEFAULT-DENY** block proves the Auditor
reads but redeem → 403, and a Participant is 403 on every surface (SC-005).

**Alternatives rejected.** A new `metering:*`/`coupon:*` permission set — rejected: the surfaces are
commercial reads/writes that the existing billing roles already gate; adding permissions would
fragment the matrix.

---

## R9 — Append-only DB triggers for the two evidence ledgers; mutable read-models/catalogs left
untriggered — resolves the tamper-evidence question

**Decision.** Add `no_update`/`no_delete` triggers (reusing `audit_append_only()`) to `metered_usage`
and `coupon_redemption` in `append_only.sql` (the source of truth, pasted into the migration tail).
Leave `cogs_daily_fact` (a recomputed read-model), `dunning_schedule` (a mutable state machine), and
`coupon` + `cost_rate` (mutable catalogs) without triggers.

**Rationale.** Article XVI: the evidence tables (a recorded usage fact, a redemption) must be
permanent; the recompute/state/catalog tables are by-design mutable. Each trigger is
`to_regclass`-guarded so the statement is a no-op until 040 creates the table and binds thereafter.

**Alternatives rejected.** Triggering the COGS/dunning/catalog tables — rejected: they are
legitimately updated (refresh recompute, attempt advance, rate change).

---

## R10 — Idempotent boot seed for the cost-rate + coupon catalogs — resolves the catalog-data question

**Decision.** `seedBillingCost(prisma, unitCostByMeter)` upserts one `CostRate` per known meter (from
`COGS_UNIT_COST_BY_METER`) and a small starter `Coupon` catalog (upsert by code). Called from
`BillingModule.onModuleInit` (and directly from the test harness). Re-running never duplicates.

**Rationale.** The COGS read-model + the coupon surfaces need data at boot; an idempotent upsert keyed
on the natural key (meter / code) is safe to re-run on every boot and in tests. Exposed as a plain
function (taking a `PrismaClient`) so the API bootstrap and the test harness share it.

**Alternatives rejected.** A SQL data migration — rejected: a code seed is re-runnable, testable, and
keeps the rate values tied to the env config (`COGS_UNIT_COST_BY_METER`).

---

## R11 — PII-free SYSTEM audit for every change — resolves FR-008 (audit half)

**Decision.** Add seven action strings to `BILLING_ACTIONS` (`metering.usage_recorded`,
`cogs.refreshed`, `dunning.opened`, `dunning.attempt_advanced`, `dunning.exhausted`,
`dunning.recovered`, `coupon.redeemed`) and typed constructors in `metering-events.ts` (the
`billing-events.ts` precedent). Server-driven transitions (the three sweepers + webhook-applied
dunning) emit `actorType: 'SYSTEM'`; a coupon redemption emits `actorType: 'ACCOUNT'`. Every event
flows through the unchanged `AuditRecorder.record(event, tx)` in the SAME transaction; payloads carry
facts/ids/counts/minor amounts only — never a card number, payment-method token, or processor secret.

**Rationale.** Article XIV: every trust-relevant state change goes to the 009 hash-chained log; the
in-tx emit guarantees no unaudited path; the 015/024 PII-free + card-data-free precedent governs the
payload. Because `KNOWN_ACTIONS` spreads `BILLING_ACTIONS`, the new actions auto-register (no recorder
edit). The e2e spec asserts each action is recorded with the right `actorType` and target id.

**Alternatives rejected.** (a) A separate metering audit store — rejected (no parallel audit store;
009 owns integrity). (b) Best-effort post-commit audit — rejected (a crash leaves an unaudited
change).
