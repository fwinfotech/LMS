# Quickstart: Monetization Depth (040)

How to exercise feature 040 locally against the REAL endpoints + the directly-invokable sweepers. All
external connectivity stays mock/no-live (Razorpay test-mode adapter; no live re-charge — a flagged
follow-up). References [data-model.md](./data-model.md), [contracts/](./contracts/), and the
[plan](./plan.md); does not duplicate field lists. The four 040 sweeps are env-flagged `@Cron`,
**inert under `NODE_ENV=test`** (the AppModule disables crons), and **directly invokable** — the
`money-metering.e2e.spec.ts` invariants invoke them straight from the booted container (the 015 trial
/ 018 analytics precedent).

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (see `memory/local-db-setup.md`).
- From repo root: `pnpm install` (regenerates the Prisma client via `postinstall`).
- Set the DB URL for DB-hitting commands:
  `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 040_money_metering
```
Adds the `UsageMeter`/`DunningStatus`/`DiscountType` enums; the `MeteredUsage`, `CogsDailyFact`,
`DunningSchedule`, `Coupon`, `CouponRedemption`, `CostRate` models; the `Plan.pricesByCurrency` +
`Invoice.discountMinor`/`couponCode` columns; the `Organization` back-relations; and the
`metered_usage` + `coupon_redemption` append-only triggers (the migration tail mirrors
`prisma/migrations-extra/append_only.sql`). Confirm it is additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Env (safe dev defaults — all sweeps OFF, Article X)

```
SUPPORTED_BILLING_CURRENCIES=INR,USD,EUR,GBP
USAGE_METER_SWEEP_ENABLED=false        # tests invoke meterDue() directly
COGS_REFRESH_SWEEP_ENABLED=false       # tests invoke refreshCogs() directly
DUNNING_SWEEP_ENABLED=false            # tests invoke sweep() directly
DUNNING_MAX_ATTEMPTS=4
DUNNING_BACKOFF_BASE_SEC=86400
COGS_UNIT_COST_BY_METER=SFU_PARTICIPANT_MINUTES=10,RECORDING_GB_STORED=200,AI_TRANSCRIPTION_TOKENS=2
```
`seedBillingCost` runs in `BillingModule.onModuleInit` — it upserts one `CostRate` per meter (from
`COGS_UNIT_COST_BY_METER`) + the starter coupons (`WELCOME10`, `SAVE500INR`). Re-running never
duplicates.

## 3. Regenerate the contract + client (after the controllers exist)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates schema.ts
```
The frontends consume `@repo/api-client` only (Article XIX). Commit `packages/api-client/src/schema.ts`.

## 4. Usage metering — record + read (FR-003/FR-004, US: metering)

The meter is server-decided. The recorder seam is `MeteredUsageRecorder.record(tx, …)`; the sweep
(`UsageMeterSweeper.meterDue({ organizationId, from?, at? })`) computes minutes/GB/tokens from
`ParticipantMediaState` / `Recording` / `AiTranscriptionSession`.

1. Record one fact (in a tx) for `(org, SFU_PARTICIPANT_MINUTES, '2026-06', sourceRef)`. Re-record the
   SAME `(org, meter, periodKey, sourceRef)` with a different quantity → the recorder returns `false`
   (a caught-P2002 no-op); exactly one row persists and the FIRST quantity survives (SC-001).
2. A NEW `sourceRef` in the SAME period → a NEW append-only row (a correction is never an edit).
3. A raw `UPDATE`/`DELETE` on `metered_usage` → **refused** by the DB trigger.
4. Read: `GET /orgs/{orgId}/billing/usage` (`billing:read`) → `{ items: [{ meter, periodKey,
   quantityMicro }] }`, summed per meter/period (`quantityMicro` is a decimal string — BigInt).

## 5. COGS read-model — refresh + read (FR-005)

1. Record some usage (step 4), then `await cogsRefreshSweeper.refreshCogs({ organizationId })`. It
   reads `MeteredUsage` facts only, attributes `costMinor = round(quantityMicro × CostRate.unitCostMicro
   / 1e12)`, and upserts `CogsDailyFact` on `(org, bucketDate, meter)`.
2. `GET /orgs/{orgId}/billing/cogs` (`billing:read`) → `{ currency, items: [{ bucketDate, meter,
   quantityMicro, costMinor }], totalCostMinor }`. The item keys are a fixed, content-free shape (no
   PII).
3. Re-run `refreshCogs` → identical fact rows (idempotent, no double-count).

## 6. Multi-currency invoice + coupon discount (FR-001/FR-002/FR-007)

The issuer prices in the plan's currency; a per-currency entry in `Plan.pricesByCurrency` overrides
the base price; a redeemed-and-active coupon discounts the subtotal pre-tax.

1. Create a `Plan` with `currency: "USD"`, `perSeatPriceMinor: 1200`; subscribe (3 seats). Issue an
   invoice (the webhook `PAYMENT_SUCCEEDED` path, or the sweeper). The invoice carries `currency:
   "USD"`, `subtotalMinor = 3 × 1200`, and reconciles `subtotal − discount + tax = total`.
2. An INR plan with a GST profile still produces the 024 CGST/SGST/IGST split that reconciles.
3. Redeem a PERCENT coupon: `POST /orgs/{orgId}/billing/coupons/redeem` `{ code }` (`billing:manage`)
   → **201**. The next issued invoice carries `discountMinor` (= percent × subtotal), the snapshot
   `couponCode`, and STILL reconciles (tax on the post-discount base).

## 7. Coupons — redeem, catalog, double-redeem guard (FR-007)

1. `GET /orgs/{orgId}/billing/coupons/catalog` (`billing:read`) → the active platform coupons `{
   items: [{ code, description, discountType, discountValue, currency }] }`.
2. `POST …/coupons/redeem` `{ code }` → **201** `{ id, code, redeemedAt }`; audited `coupon.redeemed`.
3. Redeem the SAME code for the SAME org again → **409 `COUPON_ALREADY_REDEEMED`** (the per-org
   `@@unique` guard; SC-004). Exactly one redemption row persists.
4. An unknown code → **404 NOT_FOUND**; an inactive/expired code → **422 COUPON_INACTIVE**. The SAME
   code CAN be redeemed by a DIFFERENT org (the guard is per-org, not platform-wide).
5. `GET …/coupons/redemptions` (`billing:read`) → this org's redemptions (newest first; tenant-scoped
   → a foreign org's redemption is invisible).

## 8. Dunning — open / advance / exhaust / recover (FR-006)

Dunning is server-authoritative on the webhook ledger.

1. Send a signed `PAYMENT_FAILED` Razorpay webhook (`POST /billing/webhooks/razorpay`, public,
   signature-verified) → the subscription goes `PAST_DUE` and ONE `RETRYING` `DunningSchedule` opens
   (audited `dunning.opened`). A REPLAYED `PAYMENT_FAILED` (distinct eventId) opens **no second**
   schedule (the `@@unique([subscriptionId, status])` guard; SC-003).
2. `await dunningSweeper.sweep({ at })` advances exactly one attempt per due run (exponential backoff
   pushes `nextAttemptAt` out; a duplicate tick at the same instant does NOT double-advance). At the
   ceiling it transitions `EXHAUSTED`, sets `resolvedAt`, and **lapses the subscription** (`LAPSED`)
   (audited `dunning.exhausted`).
3. A signed `PAYMENT_SUCCEEDED` recovers the open schedule (`RETRYING → RECOVERED`, audited
   `dunning.recovered`) inside the webhook tx, freeing the slot so a future failure opens a fresh
   schedule.
4. `GET /orgs/{orgId}/billing/dunning` (`billing:read`) → `{ items: [{ id, status, attempt,
   maxAttempts, nextAttemptAt, openedAt, resolvedAt }] }` (newest first).

## 9. Tenant isolation + default-deny (FR-008, SC-005)

1. Org B's owner on org A's `usage`/`cogs`/`dunning`/`coupons/*` → **404** (tenant scope; never org
   A's data).
2. An **Auditor** reads usage/COGS/dunning + the coupon catalog (200) but redeem → **403** (read-only;
   no rbac change for 040).
3. A **Participant** is **403** on every 040 surface (read or redeem).

## 10. Run the gate (all green before report)

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck && pnpm -r lint && pnpm -r build
pnpm --filter @repo/api test -- money-metering.e2e   # the 040 invariants
pnpm gate                                             # full chain incl. gate:security
```
The 040 invariant suite is `apps/api/test/money-metering.e2e.spec.ts` (the loudly-named blocks:
METERING-APPEND-ONLY + IDEMPOTENT, MULTI-CURRENCY-RECONCILE, DUNNING-EXACTLY-ONCE,
COUPON-DOUBLE-REDEEM, COGS-CONTENT-FREE + TENANT-ISOLATED, DEFAULT-DENY, plus the SC-006
sweeps-inert-under-test assertion). The cross-cutting `tenant-isolation-matrix.spec.ts` covers the
billing surface generically.
