# Phase 1 — Data Model: Billing & Subscriptions (015)

All changes are **additive** to `packages/database/prisma/schema.prisma`. **No existing
model is altered** except `Organization`, which gains additive back-relations only. One
versioned migration (`<ts>_billing`) plus one append-only-`Invoice` trigger in
`prisma/migrations-extra/append_only.sql`. Conventions match the existing schema (uuid
PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation
with `onDelete: Cascade` where appropriate, `@@index([organizationId, …])`,
`createdAt`/`updatedAt`, amounts stored as **integer minor units** — paise — never
floats).

Tenant scoping rule (Article VII): every owned model carries `organizationId` and is
read/written **only** through the request-scoped `TenantPrismaService`. The `Plan` and
`AddOn` **catalogs are platform-level** (no `organizationId`) read-only reference data;
an org's **selection** is org-scoped via `Subscription` / `SubscriptionAddOn`.

---

## 1. Enums (additive)

```prisma
/// Subscription lifecycle status (FR-002, FR-016). TRIALING → ACTIVE (convert) or
/// LAPSED (lapse) at trial end; ACTIVE → PAST_DUE on a failed payment (grace policy);
/// PAST_DUE → ACTIVE (recovered) or CANCELLED (beyond grace / owner cancels).
enum SubscriptionStatus {
  TRIALING
  ACTIVE
  PAST_DUE
  CANCELLED
  LAPSED
}

/// Billing interval for a plan / period (MVP: MONTH; YEAR allowed). Per-seat and/or
/// flat pricing are plan fields; the interval drives period rollover.
enum BillingInterval {
  MONTH
  YEAR
}

/// A seat grant's nature (FR-009). PERMANENT = the base/paid seat block; TEMPORARY =
/// a seasonal grant valid for a bounded window that expires server-side.
enum SeatGrantType {
  PERMANENT
  TEMPORARY
}

/// A seat grant's lifecycle (FR-009). ACTIVE counts toward the allowance; EXPIRED is a
/// server-driven, audited expiry (TEMPORARY only); REVOKED is an owner removal.
enum SeatGrantStatus {
  ACTIVE
  EXPIRED
  REVOKED
}

/// A subscription's add-on enablement (FR-011). ENABLED extends entitlements; DISABLED
/// is a reverted add-on (kept as a row for history/audit).
enum AddOnStatus {
  ENABLED
  DISABLED
}

/// Invoice state (FR-022). DRAFT (assembled, pre-finalize) → ISSUED (immutable record);
/// PAID/VOID reflect payment outcome. An ISSUED invoice never changes (append-only trigger).
enum InvoiceStatus {
  DRAFT
  ISSUED
  PAID
  VOID
}

/// The processor-agnostic applied-event kind (FR-021). Mirrors the webhook event types
/// the PaymentProcessorPort normalizes to.
enum PaymentEventType {
  PAYMENT_SUCCEEDED
  PAYMENT_FAILED
  SUBSCRIPTION_UPDATED
  SUBSCRIPTION_CANCELLED
}
```

---

## 2. Plan / AddOn catalog (platform-level reference; no `organizationId`)

```prisma
/// Plan — a catalog entry defining a tier's ENTITLEMENTS (FR-001). Platform-level
/// reference data (NOT org-scoped); an org's selection is the Subscription. The
/// `entitlements` JSON carries the numeric plan limits + the premium/compliance
/// feature-gate keys (the single shape the EntitlementService + the four plan-limit
/// adapters read). Includes vertical-oriented plans (the `vertical` label, presentation
/// only — the model is shared). Seeded; not org-writable.
model Plan {
  id          String  @id @default(uuid())
  key         String  @unique // stable machine key, e.g. "free", "therapy_pro", "legal_enterprise"
  name        String // i18n key or display name (localized in the SPA)
  description String?
  vertical    String? // "therapy" | "legal" | "education" | "fitness" | null (generic) — presentation only

  interval        BillingInterval @default(MONTH)
  perSeatPriceMinor Int           @default(0) // per-seat price in paise (0 = flat-only or free)
  flatPriceMinor    Int           @default(0) // flat monthly price in paise (0 = per-seat-only or free)
  currency          String        @default("INR")
  baseSeats         Int           @default(1) // seats included in the flat price

  /// The entitlement blob the resolution reads (data-model §6 shape):
  ///   { "limits": { "maxDurationMinutes": 60, "maxConcurrentActiveMeetings": 3,
  ///                  "maxRoomParticipants": 10, "maxMediaParticipants": 10,
  ///                  "fileMaxSizeBytes": 26214400, "fileAllowedMimeTypes": [...],
  ///                  "maxSeats": 25 },
  ///     "features": ["recording", "compliance_pack", "branding", ...] }
  /// A null/absent numeric limit = unbounded (the safe-permissive default).
  entitlements Json

  isActive  Boolean  @default(true) // a retired plan stays for existing subs but is not selectable
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  subscriptions Subscription[]

  @@index([isActive])
}

/// AddOn — a catalog entry for an enable-able package that EXTENDS entitlements
/// (FR-011): a compliance pack, a recording-storage pack, a vertical package.
/// Platform-level reference; an org's enablement is SubscriptionAddOn. The
/// `entitlements` JSON extends the resolved set (same shape as Plan.entitlements;
/// additive — features are unioned, numeric limits raise the ceiling).
model AddOn {
  id          String  @id @default(uuid())
  key         String  @unique // "compliance_pack" | "recording_storage" | "vertical_legal" | …
  name        String
  description String?
  priceMinor  Int     @default(0) // add-on price in paise (reflected on the invoice)
  currency    String  @default("INR")

  entitlements Json // additive entitlement extension (features unioned; limits raise the ceiling)

  isActive  Boolean  @default(true)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  subscriptionAddOns SubscriptionAddOn[]

  @@index([isActive])
}
```

---

## 3. Subscription (org-scoped commercial state)

```prisma
/// Subscription — an organization's commercial state (FR-002…FR-006). One row per org
/// (1:1). status/period transitions are SERVER-AUTHORITATIVE (the BillingTrialSweeper);
/// every transition audited. `processorSubscriptionRef` maps an inbound webhook back to
/// this org (NEVER a client-supplied org id). `lastAppliedEventAt` is the stale-event
/// guard marker (an older event is rejected — no overwrite of newer state).
model Subscription {
  id             String @id @default(uuid())
  organizationId String @unique // 1:1 with Organization; tenant boundary (FR-002)
  planId         String? // null = no plan configured yet (safe-permissive numeric default applies)

  status SubscriptionStatus @default(TRIALING)
  seats  Int                @default(1) // the base/permanent paid seat count (grants add on top)

  trialEndsAt        DateTime? // when TRIALING; the convert-or-lapse due instant (Article X)
  currentPeriodStart DateTime?
  currentPeriodEnd   DateTime? // the period-rollover due instant (Article X)
  pastDueSince       DateTime? // set when entering PAST_DUE; grace window = pastDueSince + PAST_DUE_GRACE_DAYS
  cancelledAt        DateTime?

  processorSubscriptionRef String? @unique // processor's subscription id/ref (webhook → org mapping)
  lastAppliedEventAt       DateTime? // stale-event guard (the processor-event timestamp of the last applied event)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization     Organization        @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  plan             Plan?               @relation(fields: [planId], references: [id])
  seatGrants       SeatGrant[]
  addOns           SubscriptionAddOn[]
  invoices         Invoice[]
  paymentMethods   PaymentMethodRef[]
  processedEvents  ProcessedWebhookEvent[]

  @@index([status, trialEndsAt]) // sweeper claim: TRIALING due
  @@index([status, currentPeriodEnd]) // sweeper claim: ACTIVE period rollover
  @@index([organizationId])
}
```

---

## 4. Seats & Add-ons (org-scoped)

```prisma
/// SeatGrant — a block of seats granted to a subscription (FR-008…FR-010). PERMANENT =
/// the base paid block (mirrors Subscription.seats for additive history); TEMPORARY =
/// a seasonal grant with `expiresAt` that the sweeper expires server-side (audited).
/// The seat ALLOWANCE = base seats + sum(ACTIVE grant seats). Relates to 001's
/// Membership (a seat backs an active member) but does NOT own the user lifecycle.
model SeatGrant {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-008)
  subscriptionId String

  type   SeatGrantType   @default(TEMPORARY)
  status SeatGrantStatus @default(ACTIVE)
  seats  Int // how many seats this grant adds

  startsAt  DateTime  @default(now())
  expiresAt DateTime? // TEMPORARY only — the server-driven expiry due instant (Article X)
  reason    String? // PII-light free text (why granted) — audited

  grantedByAccountId String
  revokedByAccountId String?
  revokedAt          DateTime?
  correlationId      String
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  subscription Subscription @relation(fields: [subscriptionId], references: [id], onDelete: Cascade)

  @@index([status, expiresAt]) // sweeper claim: ACTIVE TEMPORARY grants due to expire
  @@index([organizationId, status])
  @@index([subscriptionId, status])
}

/// SubscriptionAddOn — an org's enablement of a catalog AddOn (FR-011). Extends the
/// resolved entitlements while ENABLED; DISABLED reverts (row kept for history/audit).
model SubscriptionAddOn {
  id             String @id @default(uuid())
  organizationId String // tenant boundary
  subscriptionId String
  addOnId        String

  status AddOnStatus @default(ENABLED)

  enabledByAccountId  String
  disabledByAccountId String?
  enabledAt           DateTime  @default(now())
  disabledAt          DateTime?
  correlationId       String
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  subscription Subscription @relation(fields: [subscriptionId], references: [id], onDelete: Cascade)
  addOn        AddOn        @relation(fields: [addOnId], references: [id])

  @@unique([subscriptionId, addOnId, status]) // one ENABLED row per (sub, addon); re-enabling is idempotent
  @@index([organizationId, status])
}
```

---

## 5. Invoices (org-scoped, IMMUTABLE)

```prisma
/// Invoice — an IMMUTABLE record of a billing event (FR-022, FR-023). Reflects the
/// plan/seats/add-ons (via InvoiceLineItem) and the period covered; notes India GST/tax
/// fields. ISSUED invoices NEVER change — enforced by an append-only trigger in
/// prisma/migrations-extra/append_only.sql (blocks UPDATE/DELETE, mirroring audit_log /
/// consent_record). A later plan change produces a NEW invoice; the past one is untouched.
model Invoice {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-024)
  subscriptionId String
  invoiceNumber  String @unique // stable human/machine number (e.g. "INV-2026-000123")

  status InvoiceStatus @default(ISSUED)

  periodStart DateTime
  periodEnd   DateTime

  currency        String @default("INR")
  subtotalMinor   Int // sum of line items, paise
  taxRatePercent  Int    @default(18) // GST_RATE_PERCENT — documented simplification (FR-022)
  taxAmountMinor  Int    @default(0)
  totalMinor      Int

  gstin          String? // org-supplied GSTIN (optional)
  placeOfSupply  String? // org-supplied place of supply (optional)

  issuedAt  DateTime @default(now())
  createdAt DateTime @default(now())

  organization Organization      @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  subscription Subscription      @relation(fields: [subscriptionId], references: [id], onDelete: Cascade)
  lineItems    InvoiceLineItem[]

  @@index([organizationId, issuedAt])
}

/// InvoiceLineItem — one billed line on an invoice (plan / seat block / add-on). Carries
/// the snapshot label + quantity + unit price so the invoice is self-describing and
/// immutable (a later catalog change does not alter a past invoice).
model InvoiceLineItem {
  id        String @id @default(uuid())
  invoiceId String

  description    String // snapshot label, e.g. "Therapy Pro — 25 seats (Jun 2026)"
  quantity       Int    @default(1)
  unitPriceMinor Int
  amountMinor    Int // quantity * unitPriceMinor

  invoice Invoice @relation(fields: [invoiceId], references: [id], onDelete: Cascade)

  @@index([invoiceId])
}
```

> **Append-only constraint (migrations-extra)**: a Postgres trigger on `Invoice` raises
> on `UPDATE`/`DELETE` of an `ISSUED`/`PAID`/`VOID` row (DRAFT assembly is allowed
> pre-finalize), mirroring the `audit_log` / `consent_record` append-only triggers.
> `InvoiceLineItem` is written once with its invoice in the issuing transaction and not
> mutated thereafter.

---

## 6. Payment method reference & processed-webhook ledger

```prisma
/// PaymentMethodRef — a TOKEN/REFERENCE to a payment instrument held by the processor
/// (FR-018). NEVER raw card data — only the processor token + a display-safe hint
/// (brand + last4 the processor returns, which is NOT a card number). Org-scoped;
/// redacted in operational logs.
model PaymentMethodRef {
  id             String @id @default(uuid())
  organizationId String // tenant boundary
  subscriptionId String

  processor      String // "razorpay"
  token          String // the processor's token/ref — NOT a card number (redacted in logs)
  brandHint      String? // e.g. "visa" (display only)
  last4Hint      String? // e.g. "4242" (display only — NOT the full PAN)
  isDefault      Boolean @default(true)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  subscription Subscription @relation(fields: [subscriptionId], references: [id], onDelete: Cascade)

  @@index([organizationId])
  @@index([subscriptionId, isDefault])
}

/// ProcessedWebhookEvent — the EXACTLY-ONCE ledger (FR-019). A unique (processor,
/// eventId) makes a duplicate/replayed webhook a caught no-op (the dedupe row is
/// inserted IN THE SAME TRANSACTION as the apply). `eventTimestamp` is the stale-event
/// guard input (compared against Subscription.lastAppliedEventAt).
model ProcessedWebhookEvent {
  id             String @id @default(uuid())
  processor      String // "razorpay"
  eventId        String // the processor's event id (idempotency key)
  eventType      PaymentEventType
  eventTimestamp DateTime // the processor's event time (stale-event ordering guard)

  organizationId String? // resolved from the subscription ref; null if unmappable (rejected, recorded)
  subscriptionId String?

  appliedAt     DateTime @default(now())
  correlationId String

  subscription Subscription? @relation(fields: [subscriptionId], references: [id])

  @@unique([processor, eventId]) // the exactly-once primitive
  @@index([organizationId])
}
```

---

## 7. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields + 001–014 back-relations unchanged …

  // Feature 015 back-relations (additive) — billing & subscriptions.
  subscription           Subscription?           // 1:1 org commercial state
  seatGrants             SeatGrant[]
  subscriptionAddOns     SubscriptionAddOn[]
  invoices               Invoice[]
  paymentMethods         PaymentMethodRef[]
}
```

---

## 8. Entitlement value (resolved at read time — not a stored model)

`EntitlementService.resolve(orgId)` returns an in-memory `OrgEntitlements` (shape in
`packages/shared/src/billing.ts`), NOT a persisted row:

```ts
interface OrgNumericLimits {
  maxDurationMinutes: number | null;          // → PlanLimitsPort (002)
  maxConcurrentActiveMeetings: number | null; // → PlanLimitsPort (002)
  maxRoomParticipants: number | null;         // → RoomCapacityPort (003)
  maxMediaParticipants: number | null;        // → MediaCapacityPort (004)
  fileMaxSizeBytes: number | null;            // → FilePlanLimitsPort (010)
  fileAllowedMimeTypes: readonly string[] | null; // → FilePlanLimitsPort (010)
  maxSeats: number | null;
}
interface OrgEntitlements {
  organizationId: string;
  status: SubscriptionStatus | 'NONE';  // 'NONE' = no plan configured (safe-permissive)
  seatAllowance: number;                // base seats + sum(ACTIVE grant seats)
  limits: OrgNumericLimits;             // null = unbounded (safe-permissive default)
  features: ReadonlySet<string>;        // entitled premium/compliance gate keys (default-deny absent)
}
```

Resolution policy (research B4): `TRIALING`/`ACTIVE` → full plan; `PAST_DUE` within
grace → full; `PAST_DUE` beyond grace / `LAPSED` / `CANCELLED` → free-tier-or-none;
**no subscription row** → `status='NONE'`, all numeric limits `null` (unbounded),
`features` empty (premium gates default-deny). The four plan-limit adapters read
`limits.*` from this value; `entitlements` GET returns it; per-capability helpers
(`isEntitled` / `limit`) wrap it.

---

## 9. Indexes & integrity summary

- **Sweeper claim indexes** (Article X due-time-bucketed): `Subscription
  @@index([status, trialEndsAt])`, `@@index([status, currentPeriodEnd])`; `SeatGrant
  @@index([status, expiresAt])`.
- **Tenant scoping**: every owned model has `organizationId` + an `@@index` on it (the
  `TenantPrismaService` filters all reads/writes).
- **Idempotency / exactly-once**: `ProcessedWebhookEvent @@unique([processor, eventId])`;
  `SubscriptionAddOn @@unique([subscriptionId, addOnId, status])`; `Subscription
  @@unique([organizationId])` (1:1); `Subscription.processorSubscriptionRef @unique`
  (webhook→org mapping); `Invoice.invoiceNumber @unique`.
- **Immutability**: `Invoice` UPDATE/DELETE blocked by the `migrations-extra` trigger.
- **Money**: all amounts are integer **minor units (paise)**; never floats.

## 10. Migration plan

- One additive migration `<ts>_billing` adds the nine models + the seven enums + the
  `Organization` back-relations. No existing column/model changed.
- `prisma/migrations-extra/append_only.sql` gains the `Invoice` append-only trigger
  (applied the same way the repo applies the `audit_log` / `consent_record` triggers).
- A seed (idempotent upsert by `key`) populates the `Plan` + `AddOn` catalogs (a
  free/starter tier + at least one paid + one vertical tier; a compliance-pack +
  recording-storage add-on) so the catalog/quote + entitlement tests have data.
