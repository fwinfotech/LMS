# Data Model: Coupons & B2B Seat Licensing

**Feature ID:** `041-coupons-seat-licensing`
Extends: `apps/api/src/modules/billing` (models `BillingProduct`, `BillingPlan`, `BillingInvoice`,
`BillingPayment`; service `BillingService`, `BillingEntitlementService`) ·
`apps/api/src/modules/enrollments` (`EnrollmentsService.enroll`/`withdraw`) ·
`apps/api/src/modules/auth` (`EntitlementRegistry`, `PolicyService`). New models in
`packages/database/prisma/schema.prisma`: `Coupon`, `CouponRedemption`, `SeatPool`, `SeatAssignment`,
`Trial`.

## Entities

### Coupon
A redeemable discount code owned by exactly one organization.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `code` | string | the human-entered code; unique per `(tenantId, code)` |
| `kind` | enum `percent` \| `fixed` | percentage or fixed-amount discount |
| `percentBps` | int? | for `percent`: basis points (e.g. `1500` = 15%); null for `fixed` |
| `amountCents` | int? | for `fixed`: discount in integer cents; null for `percent` |
| `currency` | string | default `INR`; meaningful for `fixed` (FR-017) |
| `scope` | enum `any` \| `course` \| `category` | what purchases it applies to (FR-003) |
| `courseId` | UUID? | required when `scope='course'` |
| `categoryId` | UUID? | required when `scope='category'` |
| `expiresAt` | timestamp (UTC)? | optional expiry (FR-002) |
| `maxRedemptions` | int? | optional total-redemption cap (FR-002) |
| `maxPerLearner` | int? | optional per-learner cap (FR-002) |
| `redeemedCount` | int | running total of settled redemptions; default `0` |
| `active` | boolean | default `true`; soft-disable without delete |
| `createdAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC)? | soft-delete (Art. IX) |

### CouponRedemption
The record that a learner applied a coupon to a settled purchase. Written **once per settled purchase**
in the settlement transaction.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `couponId` | UUID | the redeemed coupon |
| `learnerId` | UUID | the account that redeemed |
| `invoiceId` | UUID | the `BillingInvoice` settled with the discount |
| `discountCents` | int | the amount discounted (>= 0; clamped, never the credit) |
| `redeemedAt` | timestamp (UTC) | immutable |

No `updatedAt`/`deletedAt` — a redemption is an append-only fact (counts toward caps; never mutated).

### SeatPool
A quantity of seats an organization bought against a paid course (the org-level license of 006).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `courseId` | UUID | the covered paid offering |
| `totalSeats` | int | seats bought (> 0) |
| `assignedSeats` | int | currently-assigned count; default `0` (`available = total − assigned`) |
| `currency` | string | default `INR` |
| `purchasedInvoiceId` | UUID? | the `BillingInvoice` that funded the pool |
| `createdAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC)? | soft-delete (Art. IX) |

### SeatAssignment
The link giving one learner a seat from a pool. `assigned` confers paid access; `revoked` is retained
for audit.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `poolId` | UUID | the pool the seat comes from |
| `courseId` | UUID | denormalized from the pool for the entitlement read index |
| `learnerId` | UUID | the assigned member (must already belong to the org — FR-018) |
| `status` | enum `assigned` \| `revoked` | |
| `assignedAt` | timestamp (UTC) | grant moment |
| `revokedAt` | timestamp (UTC)? | set on revoke; row is never deleted |
| `enrollmentId` | UUID? | the 015 enrollment granted on assign (for clean withdraw) |

### Trial
A time-boxed grant of temporary access to a paid offering for one learner.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `learnerId` | UUID | the learner trialling |
| `courseId` | UUID | the covered offering (a course in this release) |
| `status` | enum `active` \| `lapsed` \| `converted` | |
| `startsAt` | timestamp (UTC) | trial window start |
| `expiresAt` | timestamp (UTC) | trial window end (UTC; rendered in tz, Art. XV) |
| `enrollmentId` | UUID? | the 015 enrollment granted while active |
| `createdAt` | timestamp (UTC) | |

## Value objects / enumerations

- **Money / discount:** integer cents, no floats. `applyDiscount(priceCents, coupon)`:
  - `fixed` → `discount = min(coupon.amountCents, priceCents)`;
  - `percent` → `discount = min(round(priceCents * percentBps / 10000), priceCents)`;
  - resulting `amountCents = max(0, priceCents − discount)`. **Never negative; never a credit/refund**
    (FR-004; spec Clarification clamp-to-zero).
- **Coupon.scope:** `any` | `course` | `category`. **Coupon.kind:** `percent` | `fixed`.
- **SeatAssignment.status:** `assigned` | `revoked`. **Trial.status:** `active` | `lapsed` | `converted`.
- **Currency:** string, default `INR` (007 renders locale-correct, FR-017).

## Read models

- **SeatPoolView** — `{ id, courseId, totalSeats, assignedSeats, availableSeats }` where
  `availableSeats = totalSeats − assignedSeats` (computed on read; never stored). Backs the P1 admin
  pool view (SC-001).
- **CouponPreview** — `{ couponId, code, originalCents, discountCents, amountDueCents, reason? }`,
  returned when a learner applies a code to an open invoice (the discounted amount, or a refusal reason).

## Invariants

- **INV-COUPON-CLAMP (FR-004):** the discounted `amountCents = max(0, price − discount)` is never
  negative, and `discountCents` recorded never exceeds the original price — a code never produces a
  credit, refund, or payout. *(Covered by `test:invariants:gate`.)*
- **INV-ONE-COUPON (FR-005):** an invoice references **at most one** `couponId`; applying a code replaces
  the prior one (recompute from price, never compound); exactly **one** `CouponRedemption` exists per
  settled invoice. *(Invariant gate.)*
- **INV-CAP (FR-002, SC-009):** a coupon's `redeemedCount` never exceeds `maxRedemptions`, and a
  learner's redemptions never exceed `maxPerLearner` — enforced under a `FOR UPDATE` row lock at
  settlement so concurrent redemptions of the last slot cannot both succeed. *(Invariant gate.)*
- **INV-SEAT-RECONCILE (FR-006/009, SC-002):** for every pool, `assignedSeats == count(active
  assignments)` and `0 <= assignedSeats <= totalSeats`; assigned + available never exceeds total.
  *(Invariant gate.)*
- **INV-SEAT-IDEMPOTENT (FR-008, SC-003):** at most one `assigned` `SeatAssignment` per
  `(tenant, pool, learner)`; a repeated assign is a no-op consuming no extra seat. *(Partial unique +
  invariant gate.)*
- **INV-REVOKE-RETAINS (FR-010):** revoke flips `status='revoked'` (never deletes) and **does not** touch
  `LessonCompletion`/progress rows; the seat is reassignable immediately (no cooldown). *(Integration +
  invariant gate.)*
- **INV-TRIAL-ONE (FR-011, SC-007):** at most one `Trial` per `(tenant, learner, courseId)`. *(Unique +
  gate.)*
- **INV-TRIAL-WINDOW (FR-012, SC-007):** trial access is granted **only while** `status='active' AND
  expiresAt > now` — evaluated live, so access lapses at the window end with zero manual intervention and
  **no auto-charge**. *(Invariant gate.)*
- **INV-TENANT (FR-013, SC-006):** every coupon/redemption/pool/assignment/trial read & write is filtered
  by `tenantId`; a code or pool in one org affects 0 purchases or learners in another. *(Invariant gate.)*
- **INV-MEMBER (FR-018):** a seat is assigned only to an active `Account` whose `tenantId` equals the
  pool's tenant; assignment never creates/invites a member. *(Integration + gate.)*

## Domain events (transactional outbox, Art. XIV — `appendToOutbox`)

- **`CouponRedeemed`** — `{ couponId, learnerId, invoiceId, discountCents }`, on settlement of a
  discounted invoice. Single owner: this feature; consumers (analytics 037) subscribe as they ship.
- **`SeatAssigned`** — `{ poolId, courseId, learnerId, assignmentId }`, on assign.
- **`SeatRevoked`** — `{ poolId, courseId, learnerId, assignmentId }`, on revoke.
- **`TrialStarted`** — `{ trialId, learnerId, courseId, expiresAt }`, on start.
- **`TrialLapsed`** — `{ trialId, learnerId, courseId }`, emitted by the scheduler sweep when a trial's
  window ends (the access decision itself does not depend on this event — D9).

## Audit (append-only, Art. II/IX — `AuditRecordPort`)

`coupon.created`, `coupon.redeemed`, `seatpool.purchased`, `seat.assigned`, `seat.revoked`,
`trial.started`, `trial.lapsed` — each attributable to the acting principal (FR-016), written via the
shared `AUDIT_RECORD` port; the `prisma/migrations-extra/append_only.sql` trigger keeps audit append-only.

## Prisma models (to add)

```prisma
model Coupon {
  id             String    @id @default(uuid(7)) @db.Uuid
  tenantId       String    @map("tenant_id") @db.Uuid
  code           String
  kind           String    // percent | fixed
  percentBps     Int?      @map("percent_bps")
  amountCents    Int?      @map("amount_cents")
  currency       String    @default("INR")
  scope          String    @default("any") // any | course | category
  courseId       String?   @map("course_id") @db.Uuid
  categoryId     String?   @map("category_id") @db.Uuid
  expiresAt      DateTime? @map("expires_at")
  maxRedemptions Int?      @map("max_redemptions")
  maxPerLearner  Int?      @map("max_per_learner")
  redeemedCount  Int       @default(0) @map("redeemed_count")
  active         Boolean   @default(true)
  createdAt      DateTime  @default(now()) @map("created_at")
  deletedAt      DateTime? @map("deleted_at")

  redemptions CouponRedemption[]

  @@unique([tenantId, code])               // code singular per org
  @@index([tenantId, active])
  @@map("coupon")
}

model CouponRedemption {
  id            String   @id @default(uuid(7)) @db.Uuid
  tenantId      String   @map("tenant_id") @db.Uuid
  couponId      String   @map("coupon_id") @db.Uuid
  learnerId     String   @map("learner_id") @db.Uuid
  invoiceId     String   @map("invoice_id") @db.Uuid
  discountCents Int      @map("discount_cents")
  redeemedAt    DateTime @default(now()) @map("redeemed_at")

  coupon Coupon @relation(fields: [couponId], references: [id])

  @@unique([tenantId, invoiceId])          // INV-ONE-COUPON: one redemption per settled invoice
  @@index([tenantId, couponId, learnerId]) // per-learner cap count (INV-CAP)
  @@map("coupon_redemption")
}

model SeatPool {
  id                 String    @id @default(uuid(7)) @db.Uuid
  tenantId           String    @map("tenant_id") @db.Uuid
  courseId           String    @map("course_id") @db.Uuid
  totalSeats         Int       @map("total_seats")
  assignedSeats      Int       @default(0) @map("assigned_seats")
  currency           String    @default("INR")
  purchasedInvoiceId String?   @map("purchased_invoice_id") @db.Uuid
  createdAt          DateTime  @default(now()) @map("created_at")
  deletedAt          DateTime? @map("deleted_at")

  assignments SeatAssignment[]

  @@index([tenantId, courseId])
  @@map("seat_pool")
}

model SeatAssignment {
  id           String    @id @default(uuid(7)) @db.Uuid
  tenantId     String    @map("tenant_id") @db.Uuid
  poolId       String    @map("pool_id") @db.Uuid
  courseId     String    @map("course_id") @db.Uuid
  learnerId    String    @map("learner_id") @db.Uuid
  status       String    @default("assigned") // assigned | revoked
  assignedAt   DateTime  @default(now()) @map("assigned_at")
  revokedAt    DateTime? @map("revoked_at")
  enrollmentId String?   @map("enrollment_id") @db.Uuid

  pool SeatPool @relation(fields: [poolId], references: [id])

  // INV-SEAT-IDEMPOTENT: at most one ACTIVE assignment per (tenant, pool, learner).
  // Partial unique via a migration-extra index on status='assigned' (see Migration notes).
  @@index([tenantId, poolId, learnerId])
  @@index([tenantId, courseId, learnerId, status]) // entitlement read
  @@map("seat_assignment")
}

model Trial {
  id           String   @id @default(uuid(7)) @db.Uuid
  tenantId     String   @map("tenant_id") @db.Uuid
  learnerId    String   @map("learner_id") @db.Uuid
  courseId     String   @map("course_id") @db.Uuid
  status       String   @default("active") // active | lapsed | converted
  startsAt     DateTime @default(now()) @map("starts_at")
  expiresAt    DateTime @map("expires_at")
  enrollmentId String?  @map("enrollment_id") @db.Uuid
  createdAt    DateTime @default(now()) @map("created_at")

  @@unique([tenantId, learnerId, courseId]) // INV-TRIAL-ONE
  @@index([tenantId, courseId, learnerId, status]) // entitlement read
  @@index([status, expiresAt])              // scheduler lapse sweep
  @@map("trial")
}
```

## Indexes & constraints

- `coupon` — `@@unique([tenantId, code])` (code singular per org); `@@index([tenantId, active])`.
- `coupon_redemption` — `@@unique([tenantId, invoiceId])` (one redemption per settled purchase,
  INV-ONE-COUPON); `@@index([tenantId, couponId, learnerId])` (per-learner cap count).
- `seat_pool` — `@@index([tenantId, courseId])`.
- `seat_assignment` — partial unique `(tenantId, poolId, learnerId) WHERE status='assigned'`
  (INV-SEAT-IDEMPOTENT, via migration-extra raw SQL since Prisma cannot express partial uniques in the
  schema); `@@index([tenantId, courseId, learnerId, status])` for the entitlement read.
- `trial` — `@@unique([tenantId, learnerId, courseId])` (INV-TRIAL-ONE);
  `@@index([status, expiresAt])` for the lapse sweep.

## Migration notes

- One Prisma migration adds the five tables.
- A `prisma/migrations-extra/` raw-SQL file adds the **partial unique index** on `seat_assignment`:
  `CREATE UNIQUE INDEX seat_assignment_active_uq ON seat_assignment (tenant_id, pool_id, learner_id)
  WHERE status = 'assigned';` — the race-safe backstop for INV-SEAT-IDEMPOTENT alongside the `FOR UPDATE`
  pool-row lock.
- No append-only trigger added by this feature; audit rides the existing `append_only.sql` and the
  outbox table is reused from 003. Soft-delete (`deletedAt`) on `Coupon` and `SeatPool` per Art. IX;
  `CouponRedemption`/`SeatAssignment`/`Trial` are status-/append-modeled (revoked/lapsed retained, not
  deleted — FR-010).
