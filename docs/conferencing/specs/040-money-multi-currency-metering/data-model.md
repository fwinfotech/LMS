# Phase 1 — Data Model: Monetization Depth (040)

All changes are **additive** to `packages/database/prisma/schema.prisma` and live in the
`040_money_metering` migration. This feature EXTENDS 015 billing + 024 GST invoicing **in place**
(the 024 precedent — no new module): it adds five new models + one platform catalog, adds three
columns across the existing `Plan`/`Invoice` models, and gives `Organization` additive back-relations
only. Conventions match the existing schema: uuid PK `@default(uuid())`, an `organizationId String`
tenant column + `Organization` relation (`onDelete: Cascade`) for org-owned records, `@@map`-ed
snake_case table names for the trigger-bound tables, `@@index`/`@@unique` for the query + idempotency
keys, and **integer minor-unit money** + **integer micro-unit usage** throughout (never a float).

**Tenant scoping rule (Article VII / FR-008):** every owned model carries `organizationId`. Human
read routes go through the request-scoped tenant client (`TenantPrismaService.tenant.*`, which filters
every query by the request org — a foreign org's row is invisible, surfacing cross-org `:orgId` as
**404**). Machine/sweeper paths (the meter sweep, COGS refresh, dunning sweep, the invoice issuer +
coupon discount resolver) are NOT request-scoped — they write inside the caller's `tx` with an
**explicit `organizationId` filter** (the InvoiceIssuer / GstInvoicingService / 018-analytics
precedent), so they never inject the tenant client. `Coupon` and `CostRate` are **platform-level
reference catalogs** (no `organizationId`, the `Plan`/`AddOn` precedent) — no back-relation.

**Append-only rule (Article XVI):** `metered_usage` and `coupon_redemption` are evidence ledgers —
their UPDATE/DELETE are refused at the **DB level** by triggers reusing `audit_append_only()`
(`packages/database/prisma/migrations-extra/append_only.sql`, the `audit_event` / `poll_vote` /
`interop_import_row` template). `cogs_daily_fact` (a derived read-model the @Cron refresh recomputes
on the same key — the 018 `AnalyticsDailyFact` precedent), `dunning_schedule` (a mutable
attempt-counter state machine), and the `coupon` / `cost_rate` catalogs are **intentionally** left
without a trigger.

**Money / usage units:** money is integer **minor units** (paise/cents) in `*Minor` fields. Usage is
integer **micro-units** in `quantityMicro` (a `BigInt`): minutes (micro-unit = whole minute), GB ×
`1_000_000` (a fractional GB is exact), tokens (micro-unit = whole token). The cost rate
`unitCostMicro` is *minor units per ONE micro-unit of the meter × 1e6*, so `costMinor =
round(quantityMicro × unitCostMicro / 1e12)` (integer half-up via BigInt).

---

## 1. Enums (additive)

```prisma
/// Feature 040 — the metered cost driver a MeteredUsage / CogsDailyFact / CostRate row concerns
/// (FR-003). SFU participant-minutes (computed from completed ParticipantMediaState presences, 004),
/// recording GB-stored (computed from FINALIZED Recording.sizeBytes, 008), AI transcription tokens
/// (a PROXY from AiTranscriptionSession until 033 persists real counts — a flagged follow-up).
enum UsageMeter {
  SFU_PARTICIPANT_MINUTES
  RECORDING_GB_STORED
  AI_TRANSCRIPTION_TOKENS
}

/// Feature 040 — a dunning schedule's lifecycle (FR-006). RETRYING = a failed payment opened a
/// server-authoritative retry schedule; RECOVERED = a later PAYMENT_SUCCEEDED closed it; EXHAUSTED
/// = the max attempts were spent → the subscription lapsed.
enum DunningStatus {
  RETRYING
  RECOVERED
  EXHAUSTED
}

/// Feature 040 — a coupon's discount kind (FR-007). PERCENT = an integer percent off the subtotal;
/// FIXED = a fixed minor-unit amount off (currency-bound).
enum DiscountType {
  PERCENT
  FIXED
}
```

---

## 2. `MeteredUsage` — the append-only per-(org, meter, period) usage counter (FR-003/FR-004)

```prisma
model MeteredUsage {
  id             String     @id @default(uuid())
  organizationId String     // tenant boundary (FR-008)
  meter          UsageMeter // the cost driver this row counts (FR-003)
  periodKey      String     // the bucket key 'YYYY-MM' (UTC month) the quantity falls in (FR-004)
  /// The append-only quantity in the meter's micro-unit (integer; no float usage):
  ///  SFU_PARTICIPANT_MINUTES = whole minutes; RECORDING_GB_STORED = GB × 1e6; AI_…_TOKENS = tokens.
  quantityMicro  BigInt
  /// The idempotency discriminator WITHIN a (org, meter, period): the watermark-bounded source
  /// window this counter was computed from (the meter run's high-water key, `meter@<ISO>`). A re-run
  /// of the SAME window writes the SAME ref → caught P2002 no-op; a NEW window is a NEW row the COGS
  /// read-model SUMS.
  sourceRef      String
  createdAt      DateTime   @default(now())
  correlationId  String     // the metering-run correlation id (Article XIII)

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@unique([organizationId, meter, periodKey, sourceRef]) // idempotency key (FR-003) — re-run no-ops via P2002
  @@index([organizationId, meter, periodKey])
  @@map("metered_usage") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role.** The single append-only fact table the metering sweep writes; the COGS read-model and the
  `GET …/billing/usage` view read it (summed per meter/period). Written only through
  `MeteredUsageRecorder.record(tx, …)`.
- **Append-only (DB trigger):** `metered_usage_no_update` / `metered_usage_no_delete` refuse any
  UPDATE/DELETE. A correction is a NEW `sourceRef` row, never an edit.
- **Idempotency invariant (FR-003/FR-004, SC-001):** the unique `(organizationId, meter, periodKey,
  sourceRef)` makes a re-run of the same window a caught-P2002 no-op — the meter sweep can re-run any
  number of times and never double-counts; a missed run is reconciled by the next (it re-claims
  everything past the watermark). The FIRST value survives (never overwritten).

## 3. `CogsDailyFact` — the derived per-(org, day, meter) COGS read-model (FR-005)

```prisma
model CogsDailyFact {
  id                  String     @id @default(uuid())
  organizationId      String     // tenant boundary (FR-008)
  bucketDate          DateTime   @db.Date    // the UTC day this cost falls in (period 'YYYY-MM' → first-of-month)
  meter               UsageMeter // the cost driver (FR-005)
  quantityMicro       BigInt     // the summed metered quantity (micro-unit) attributed to this day
  unitCostMicro       BigInt     // the CostRate unit cost (minor units per ONE micro-unit × 1e6, snapshot)
  costMinor           Int        // round(quantityMicro × unitCostMicro / 1e12), minor units
  refreshRunId        String     // the refresh run that wrote this fact (idempotency anchor)
  sourceHighWaterMark DateTime   // the metering high-water this fact was computed at
  createdAt           DateTime   @default(now())
  updatedAt           DateTime   @updatedAt
  correlationId       String

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@unique([organizationId, bucketDate, meter]) // idempotency key (FR-005) — re-run overwrites the SAME row
  @@index([organizationId, bucketDate])
  @@map("cogs_daily_fact")
}
```

- **Role.** The cost side of the org's commercials, the 018 `AnalyticsDailyFact` + @Cron-refresh
  pattern. `CogsRefreshSweeper.refreshCogs()` reads `MeteredUsage` **facts only** (never the hot
  source tables, FR-005), sums per (period, meter), attributes cost from the `CostRate` catalog, and
  **upserts** on `(organizationId, bucketDate, meter)`. The `GET …/billing/cogs` view reads this
  model only.
- **Mutable, no trigger.** The refresh recomputes the same key → upsert; a re-run yields identical
  rows (no double-count). Small-cohort suppression is N/A (this is the org's own cost, not a
  cross-cohort aggregate).
- **Content-free invariant (FR-005):** the fact carries only counts + minor amounts; the read view
  exposes exactly `{ bucketDate, meter, quantityMicro, costMinor }` per item — no PII/free-text.

## 4. `DunningSchedule` — the server-authoritative failed-payment retry schedule (FR-006)

```prisma
model DunningSchedule {
  id             String        @id @default(uuid())
  organizationId String        // tenant boundary (FR-008)
  subscriptionId String
  status         DunningStatus @default(RETRYING)
  attempt        Int           @default(0) // attempts SPENT so far (0 = opened, no retry applied yet)
  maxAttempts    Int           // the configured ceiling at open (DUNNING_MAX_ATTEMPTS snapshot)
  nextAttemptAt  DateTime      // when the next retry is due (the sweeper's due-row claim, Article X)
  openedAt       DateTime      @default(now())
  resolvedAt     DateTime?     // set on RECOVERED / EXHAUSTED
  lastReason     String?       // PII-free last failure/transition reason code (PAYMENT_FAILED|RETRY|EXHAUSTED|PAYMENT_SUCCEEDED)
  createdAt      DateTime      @default(now())
  updatedAt      DateTime      @updatedAt
  correlationId  String

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  subscription Subscription @relation(fields: [subscriptionId], references: [id], onDelete: Cascade)

  @@unique([subscriptionId, status])   // ONE OPEN (RETRYING) schedule per sub — replayed open → P2002 no-op (SC-003)
  @@index([status, nextAttemptAt])     // the sweeper's due-row claim (Article X)
  @@index([organizationId, status])
  @@map("dunning_schedule")
}
```

- **Role.** The dunning control plane. A `PAYMENT_FAILED` webhook opens one `RETRYING` schedule
  (`DunningService.openOnFailure`, inside the webhook's exactly-once tx); `DunningSweeper.sweep()`
  advances `attempt` with exponential backoff; at the ceiling it transitions `EXHAUSTED` **and lapses
  the subscription** (`Subscription.status = LAPSED`); a `PAYMENT_SUCCEEDED` recovers the open
  schedule (`recoverOnSuccess`, `RETRYING → RECOVERED`). The `GET …/billing/dunning` view reads it.
- **State machine.** `RETRYING` → (sweep, attempt+1<max) `RETRYING` (push `nextAttemptAt`); →
  (sweep, attempt+1≥max) `EXHAUSTED` (+ subscription `LAPSED`); → (PAYMENT_SUCCEEDED) `RECOVERED`. A
  recovered/exhausted row frees the `(subscriptionId, RETRYING)` slot so a future failure can open a
  fresh schedule.
- **Exactly-once invariants (FR-006, SC-003):**
  - The `@@unique([subscriptionId, status])` makes "one OPEN schedule per sub" a DB invariant — a
    replayed `PAYMENT_FAILED` that tries to open a second `RETRYING` row is a caught-P2002 no-op.
  - The sweeper's **guarded** `updateMany(where: { id, status: RETRYING, attempt: <current> })`
    applies each attempt at most once under concurrent/duplicate ticks (the row is claimed
    `FOR UPDATE SKIP LOCKED`).
- **Mutable, no trigger** (the attempt counter / status advance).
- **`Subscription` back-relation:** `dunningSchedules DunningSchedule[]` added to `Subscription`.

## 5. `Coupon` — the platform-level discount catalog (FR-007)

```prisma
model Coupon {
  id             String       @id @default(uuid())
  code           String       @unique // the redemption code (the app upper-cases on input)
  description    String?
  discountType   DiscountType // PERCENT (integer percent off subtotal) | FIXED (minor units off)
  discountValue  Int          // PERCENT: 1..100; FIXED: the minor-unit amount off the subtotal
  currency       String?      // FIXED coupons are currency-bound (null for PERCENT — applies in any currency)
  maxRedemptions Int?         // platform-wide redemption cap (null = unlimited)
  redeemedCount  Int          @default(0) // advisory counter (the per-org @@unique is the real guard)
  validFrom      DateTime     @default(now())
  validUntil     DateTime?    // null = no expiry
  isActive       Boolean      @default(true)
  createdAt      DateTime     @default(now())
  updatedAt      DateTime     @updatedAt

  redemptions CouponRedemption[]

  @@index([isActive])
  @@map("coupon")
}
```

- **Role.** A platform-wide promotion catalog (NOT org-scoped — the `Plan`/`AddOn` precedent),
  redeemed per org via `CouponRedemption`. Seeded idempotently by `billing-cost.seed.ts` (`WELCOME10`
  PERCENT 10%, `SAVE500INR` FIXED ₹500/INR). The active catalog is exposed by `GET
  …/billing/coupons/catalog`.
- **Active-window check.** A coupon is redeemable / applicable only while `isActive` AND `validFrom ≤
  now` AND (`validUntil` null OR `≥ now`).
- **Mutable, no trigger** (activate/retire; the advisory `redeemedCount` increments on redeem).

## 6. `CouponRedemption` — the append-only per-(org, coupon) redemption ledger (FR-007)

```prisma
model CouponRedemption {
  id                  String   @id @default(uuid())
  organizationId      String   // tenant boundary (FR-008)
  couponId            String
  code                String   // the redeemed code snapshot (the Coupon row is mutable)
  redeemedByAccountId String
  createdAt           DateTime @default(now())
  correlationId       String

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  coupon       Coupon       @relation(fields: [couponId], references: [id], onDelete: Cascade)

  @@unique([organizationId, couponId]) // at-most-once per org (FR-007) — double-redeem → P2002 → 409
  @@index([organizationId, code])
  @@map("coupon_redemption") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role.** Permanent evidence that an org redeemed a coupon; the invoice issuer's coupon discount
  resolver reads the org's active redemptions in-tx to price the discount line. The `GET
  …/billing/coupons/redemptions` view reads it (tenant-scoped → foreign invisible).
- **Append-only (DB trigger):** `coupon_redemption_no_update` / `coupon_redemption_no_delete`.
- **At-most-once invariant (FR-007, SC-004):** the `@@unique([organizationId, couponId])` makes a
  double-redeem a caught-P2002 mapped to **409 `COUPON_ALREADY_REDEEMED`**. The SAME coupon CAN be
  redeemed by a DIFFERENT org (the guard is per-org, not platform-wide).

## 7. `CostRate` — the platform-level per-meter unit-cost catalog (FR-005)

```prisma
model CostRate {
  id            String     @id @default(uuid())
  meter         UsageMeter @unique // ONE active rate per meter (the catalog is keyed by meter)
  unitCostMicro BigInt     // minor units per ONE micro-unit of the meter × 1e6 (integer, exact)
  currency      String     @default("INR")
  createdAt     DateTime   @default(now())
  updatedAt     DateTime   @updatedAt

  @@map("cost_rate")
}
```

- **Role.** The cost basis the COGS refresh attributes per metered unit. Seeded from
  `COGS_UNIT_COST_BY_METER` (default `SFU_PARTICIPANT_MINUTES=10, RECORDING_GB_STORED=200,
  AI_TRANSCRIPTION_TOKENS=2`) by `billing-cost.seed.ts` (upsert by meter; never duplicates). NOT
  org-scoped (the `Plan`/`AddOn`/`Coupon` precedent).
- **Snapshot semantics.** A `CogsDailyFact` snapshots the rate (`unitCostMicro`) at refresh time, so a
  later rate change does not retro-rewrite prior facts.
- **Mutable, no trigger** (a rate change is a re-set).

---

## 8. Extended existing models (additive columns only)

### `Plan` (+ multi-currency pricing, FR-001)

```prisma
pricesByCurrency Json? // { "USD": { "perSeatPriceMinor": 1200, "flatPriceMinor": 0 }, ... }
```

- A per-currency price table keyed by ISO currency code → `{ perSeatPriceMinor, flatPriceMinor }`
  (integer minor units). When the resolved invoice currency has an entry the issuer prices in it;
  absent ⇒ the plan's base `perSeatPriceMinor` / `flatPriceMinor` in the plan's own `currency`
  (backward-compatible — existing rows untouched, `pricesByCurrency = null`). FX conversion is OUT —
  this is a price LOOKUP, never a conversion. The existing `Plan.currency String @default("INR")` is
  the base currency.

### `Invoice` (+ coupon discount line, FR-002/FR-007)

```prisma
discountMinor Int     @default(0) // the coupon discount applied to the subtotal BEFORE tax
couponCode    String?             // the coupon code applied at issue (snapshot; null = no coupon)
```

- The reconcile invariant becomes **`subtotalMinor − discountMinor + taxAmountMinor = totalMinor`**
  in any currency (the existing `Invoice.currency` carries the issued currency). Additive/defaulted —
  existing rows backfill-free (`discountMinor = 0`, `couponCode = null` reconcile unchanged). The
  discount is pro-rated across lines so the per-line 024 round-then-sum CGST/SGST/IGST split still
  reconciles; tax is computed on the post-discount taxable base. Invoices remain append-only (the 015
  trigger).

### `Organization` (+ back-relations, additive only)

```prisma
meteredUsages     MeteredUsage[]
cogsDailyFacts    CogsDailyFact[]
dunningSchedules  DunningSchedule[]
couponRedemptions CouponRedemption[]
```

`Coupon` and `CostRate` are platform-level (no `organizationId`) → no back-relation.

---

## 9. Migration & constraints

- One additive migration `packages/database/prisma/migrations/20260620203655_040_money_metering/`
  (the enums + five models + the three extended columns + the four `Organization` back-relations).
- Non-declarative SQL (the append-only triggers for `metered_usage` + `coupon_redemption`) is the
  source of truth in `prisma/migrations-extra/append_only.sql` (hand-pasted into the migration tail
  so `prisma migrate deploy` reproduces it everywhere, Article XVI). Each is `to_regclass`-guarded
  (no-op until the table exists; binds thereafter) and reuses the shared `audit_append_only()`
  function.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 040_money_metering`,
  regenerate the client (`postinstall`), then regenerate + commit the API contract
  (`pnpm --filter @repo/api-client generate`, since `coupons.controller` + `usage.controller` + DTOs
  changed).
