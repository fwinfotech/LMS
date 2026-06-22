# Phase 1 — Data Model: Public Booking + Client Payment Collection (034)

All changes are **additive** to `packages/database/prisma/schema.prisma`. **No existing model is altered** except `Organization`, which gains additive back-relations only. One versioned migration (`20260620161749_034_booking_and_payments`). Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade`), `createdAt`/`updatedAt`, `@@map` snake_case table names, `@@index([organizationId, …])`. **All money is MINOR-unit integers** (`Int` paise), never floats.

**Tenant scoping rule (Article VII):** every owned model carries `organizationId`. The **admin control plane** reads/writes only through the request-scoped `TenantPrismaService` (auto-scoped at the data-access layer, plus an own-scope narrowing for HOST). The **`@Public` booking surface and the collection-webhook pipeline** are NON-request-scoped raw `@Inject(PRISMA)`; they resolve the org FROM the path slug (`BookablePage.organizationId`) or FROM the mapped `BookingPayment` — **never from a client-supplied org id** (FR-003/FR-005).

**Money-pipeline isolation rule (FR-007):** this is client→practitioner **collection**, kept STRICTLY DISJOINT from the org→VideoMeet SaaS `Subscription`/`Invoice`/`ProcessedWebhookEvent` path — a SEPARATE `BookingPayment` ledger + a SEPARATE `ProcessedBookingWebhookEvent` ledger + a SEPARATE webhook route/secret. The two pipelines never cross-map: **SaaS maps by `processorSubscriptionRef`; booking maps by `processorOrderRef`** (disjoint keys).

---

## 1. Enums (additive)

```prisma
/// BookablePage lifecycle (FR-001). DRAFT is unpublished (invisible to the public surface);
/// PUBLISHED resolves at /booking/:slug; UNPUBLISHED is paused (kept for history/audit).
enum BookablePageStatus {
  DRAFT
  PUBLISHED
  UNPUBLISHED
}

/// AvailabilitySlot lifecycle (FR-001). OPEN is bookable + listed publicly; HELD is reserved
/// (declared for a future hold/expiry sweeper — not minted by the shipped flow); BOOKED is
/// claimed by a Booking; CANCELLED is closed by an admin (a cancel RELEASES back to OPEN).
enum AvailabilitySlotStatus {
  OPEN
  HELD
  BOOKED
  CANCELLED
}

/// Booking lifecycle. PENDING_PAYMENT awaits the collection webhook; CONFIRMED has a minted
/// meeting; CANCELLED was cancelled (slot released); NO_SHOW was marked no-show. WAITLISTED is
/// declared but the shipped overflow path uses the separate WaitlistEntry model.
enum BookingStatus {
  PENDING_PAYMENT
  CONFIRMED
  CANCELLED
  NO_SHOW
  WAITLISTED
}

/// WaitlistEntry lifecycle (US3). ACTIVE is queued; PROMOTED was advanced to the head on a
/// cancellation; CANCELLED was withdrawn.
enum WaitlistEntryStatus {
  ACTIVE
  PROMOTED
  CANCELLED
}

/// What a BookingPayment collects (FR-006/FR-007). BOOKING_FEE = pay-at-booking (confirming a
/// reservation + minting the meeting); NO_SHOW_FEE / LATE_CANCEL_FEE = the server-authoritative
/// penalty fees. ONLY a BOOKING_FEE collection confirms a booking + mints a meeting.
enum BookingPaymentKind {
  BOOKING_FEE
  NO_SHOW_FEE
  LATE_CANCEL_FEE
}

/// BookingPayment lifecycle (FR-002). CREATED is the open processor order; PAID is the
/// collected payment (set exactly-once by the webhook); FAILED is a PAYMENT_FAILED event;
/// REFUNDED is declared for a future refund follow-up (not driven by the shipped flow).
enum BookingPaymentStatus {
  CREATED
  PAID
  FAILED
  REFUNDED
}
```

---

## 2. `BookablePage` — a practitioner's public scheduling page (FR-001/FR-003; US1)

```prisma
model BookablePage {
  id                      String             @id @default(uuid())
  organizationId          String             // tenant boundary (Article VII)
  practitionerAccountId   String             // the HOST who owns this page (own-scope gate)
  slug                    String             // public path segment; org resolved FROM this, never client-supplied
  title                   String
  description             String?
  status                  BookablePageStatus @default(DRAFT)
  durationMinutes         Int
  priceMinor              Int                @default(0)
  currency                String             @default("INR")
  requirePaymentAtBooking Boolean            @default(false)
  noShowFeeMinor          Int                @default(0)
  lateCancelFeeMinor      Int                @default(0)
  lateCancelWindowMinutes Int                @default(60)
  publishedAt             DateTime?
  createdByAccountId      String
  createdAt               DateTime           @default(now())
  updatedAt               DateTime           @updatedAt

  organization Organization       @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  slots        AvailabilitySlot[]
  bookings     Booking[]

  @@unique([organizationId, slug])
  @@index([organizationId, status])
  @@index([organizationId, practitionerAccountId])
  @@map("bookable_page")
}
```

- **Role:** the configuration aggregate for one practitioner's public scheduling. The fee-policy fields (`noShowFeeMinor`, `lateCancelFeeMinor`, `lateCancelWindowMinutes`, `priceMinor`, `requirePaymentAtBooking`) are read **server-side** by the pure `booking-fee.policy.ts` resolver and the reserve flow — never trusted from the client.
- **Tenant-scoping field:** `organizationId`. **Own-scope field:** `practitionerAccountId` — a HOST sees/mutates only pages where this equals the actor's account id (org-wide roles see all).
- **Key invariant:** `@@unique([organizationId, slug])` makes the slug unique **per org**; a duplicate create raises P2002 → `409 BOOKING_INVALID_STATE`. The public surface resolves a page by `slug` + `status = PUBLISHED` only (a DRAFT/UNPUBLISHED/forged slug → `404 BOOKING_PAGE_NOT_FOUND`, indistinguishable, no leak).
- **Note:** `createPage` ships the page as `PUBLISHED` immediately (the US1 happy path); `publishPage`/`unpublishPage` are idempotent status transitions.

---

## 3. `AvailabilitySlot` — a bookable time on a page (FR-001; US1)

```prisma
model AvailabilitySlot {
  id             String                 @id @default(uuid())
  organizationId String                 // tenant boundary, denormalized for scoping
  bookablePageId String
  startsAt       DateTime
  status         AvailabilitySlotStatus @default(OPEN)
  createdAt      DateTime               @default(now())
  updatedAt      DateTime               @updatedAt

  organization Organization    @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  page         BookablePage    @relation(fields: [bookablePageId], references: [id], onDelete: Cascade)
  booking      Booking?
  waitlist     WaitlistEntry[]

  @@unique([bookablePageId, startsAt])
  @@index([organizationId, bookablePageId, status])
  @@index([organizationId, startsAt])
  @@map("availability_slot")
}
```

- **Role:** one bookable time on a page. The public page view lists **`OPEN` slots only**, ordered by `startsAt asc`.
- **Tenant-scoping field:** `organizationId` (denormalized for direct scoping on the public/webhook paths).
- **Key invariants:** `@@unique([bookablePageId, startsAt])` blocks duplicate slots at the same start time — `openSlots` swallows the P2002 to be **idempotent per (page, startsAt)**. The `booking AvailabilitySlot.booking Booking?` 1:1 back-relation pairs with `Booking.slotId @unique` (the no-double-book primitive). The slot's `status` is kept coherent with the booking lifecycle (reserve → `BOOKED`; admin close of an OPEN slot → `CANCELLED`; a booking cancel → released back to `OPEN`).

---

## 4. `Booking` — a client's reservation (FR-001/FR-002; US2)

```prisma
model Booking {
  id               String        @id @default(uuid())
  organizationId   String        // tenant boundary
  bookablePageId   String
  slotId           String        @unique // the no-double-book primitive (FR-001)
  clientName       String        // display name only — no account, the guest precedent (Article III)
  clientContactRef String?       // optional opaque contact token; NEVER raw PII beyond a label
  status           BookingStatus @default(PENDING_PAYMENT)
  meetingId        String?       // set on CONFIRMED — the minted 002 Meeting
  priceMinor       Int           @default(0)
  currency         String        @default("INR")
  idempotencyKey   String        // client-supplied reserve idempotency key
  confirmedAt      DateTime?
  cancelledAt      DateTime?
  noShowAt         DateTime?
  createdAt        DateTime      @default(now())
  updatedAt        DateTime      @updatedAt

  organization Organization     @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  page         BookablePage     @relation(fields: [bookablePageId], references: [id], onDelete: Cascade)
  slot         AvailabilitySlot @relation(fields: [slotId], references: [id], onDelete: Cascade)
  payments     BookingPayment[]

  @@unique([bookablePageId, idempotencyKey])
  @@index([organizationId, status])
  @@index([organizationId, bookablePageId, status])
  @@map("booking")
}
```

- **Role:** a single client's reservation of a slot. A client books with a **display name only** (no account — the guest precedent); `clientContactRef` is an optional opaque label, **never raw PII**. On `CONFIRMED` the `meetingId` holds the minted 002 Meeting.
- **Tenant-scoping field:** `organizationId`.
- **Key invariants:**
  - `slotId @unique` is the **EXACTLY-ONCE no-double-book primitive** (FR-001). Two concurrent `reserve()`s race to INSERT the same `slotId`; exactly one wins, the loser's INSERT raises **P2002 → `409 SLOT_TAKEN`**.
  - `@@unique([bookablePageId, idempotencyKey])` makes `reserve()` **idempotent on the client-supplied key** (FR-002): a replay returns the existing booking (and its open processor order when still `PENDING_PAYMENT`), never a second row.
- **Note:** the model is MUTABLE (status transitions PENDING_PAYMENT → CONFIRMED / CANCELLED / NO_SHOW) and deliberately **NOT** append-only triggered.

---

## 5. `WaitlistEntry` — FIFO overflow capture (US3)

```prisma
model WaitlistEntry {
  id               String              @id @default(uuid())
  organizationId   String              // tenant boundary
  slotId           String
  position         Int                 // FIFO ordinal (1-based)
  clientName       String              // display name only (Article III)
  clientContactRef String?
  status           WaitlistEntryStatus @default(ACTIVE)
  promotedAt       DateTime?
  cancelledAt      DateTime?
  createdAt        DateTime            @default(now())
  updatedAt        DateTime            @updatedAt

  organization Organization     @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  slot         AvailabilitySlot @relation(fields: [slotId], references: [id], onDelete: Cascade)

  @@unique([slotId, position])
  @@index([organizationId, slotId, status, position])
  @@map("waitlist_entry")
}
```

- **Role:** the FIFO overflow queue for a taken slot. A public `waitlist` enqueue computes `position = max(existing) + 1`; on a cancellation the admin flow promotes the **lowest-position ACTIVE** entry to `PROMOTED`.
- **Tenant-scoping field:** `organizationId`.
- **Key invariant:** `@@unique([slotId, position])` is the **FIFO-ordering primitive** — a concurrent enqueue racing for the same position raises P2002; the enqueue loops (up to 5 attempts) recomputing the position, guaranteeing a gap-free 1-based order.

---

## 6. `BookingPayment` — the SEPARATE collection ledger (FR-002/FR-007; US2/US4)

```prisma
model BookingPayment {
  id                  String               @id @default(uuid())
  organizationId      String               // tenant boundary
  bookingId           String
  kind                BookingPaymentKind   @default(BOOKING_FEE)
  processorOrderRef   String               // the order the client pays against (booking maps by THIS, never subscriptionRef)
  processorPaymentRef String?              @unique // set on PAID — the exactly-once webhook idempotency primitive (FR-002)
  amountMinor         Int
  currency            String               @default("INR")
  status              BookingPaymentStatus @default(CREATED)
  paymentMethodToken  String?              // TOKEN ONLY — never card data
  paidAt              DateTime?
  createdAt           DateTime             @default(now())
  updatedAt           DateTime             @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  booking      Booking      @relation(fields: [bookingId], references: [id], onDelete: Cascade)

  @@index([organizationId, bookingId])
  @@index([processorOrderRef])
  @@map("booking_payment")
}
```

- **Role:** the client→practitioner collection ledger row — created at reserve (`BOOKING_FEE`) or at a no-show/late-cancel verdict (`NO_SHOW_FEE` / `LATE_CANCEL_FEE`). **NEVER the SaaS Invoice path** (FR-007).
- **Tenant-scoping field:** `organizationId`.
- **Key invariants:**
  - `processorPaymentRef @unique` is the **second exactly-once primitive** (FR-002) — a replayed webhook carrying an already-recorded payment ref hits P2002 → idempotent no-op.
  - **`processorOrderRef`** is the only mapping key the inbound webhook uses (`@@index([processorOrderRef])`) — disjoint from the SaaS `processorSubscriptionRef`, so a SaaS webhook can never resolve a booking payment (or vice versa).
  - `paymentMethodToken` is a **TOKEN ONLY** — never card data / PAN (Article III/XIV).

---

## 7. `ProcessedBookingWebhookEvent` — the APPEND-ONLY exactly-once ledger (FR-002; US5)

```prisma
model ProcessedBookingWebhookEvent {
  id               String   @id @default(uuid())
  processor        String
  eventId          String
  eventType        String
  organizationId   String
  bookingId        String?
  bookingPaymentId String?
  appliedAt        DateTime @default(now())
  correlationId    String

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@unique([processor, eventId])
  @@index([organizationId, appliedAt])
  @@map("processed_booking_webhook_event")
}
```

- **Role:** the SEPARATE exactly-once evidence for inbound collection webhooks — DISJOINT from the SaaS `ProcessedWebhookEvent`. The insert joins the apply transaction; on success the booking is confirmed + the payment marked PAID in the **same** tx.
- **Tenant-scoping field:** `organizationId` — set from the **mapped `BookingPayment`** (resolved from a stored ref, never client-asserted), unlike the nullable SaaS ledger.
- **Key invariants:**
  - `@@unique([processor, eventId])` is the **exactly-once primitive** (FR-002) — a duplicate `(processor, eventId)` insert raises P2002 → the whole tx aborts → `{ received: true, applied: false }` no-op.
  - **APPEND-ONLY at the DB level** — a `BEFORE UPDATE` / `BEFORE DELETE` trigger (`processed_booking_webhook_event_no_update` / `_no_delete`) reusing `audit_append_only()` refuses any mutation, making the replay guard tamper-evident. See [§9](#9-append-only-trigger-migrations-extra).

---

## 8. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  bookablePages                 BookablePage[]
  availabilitySlots             AvailabilitySlot[]
  bookings                      Booking[]
  waitlistEntries               WaitlistEntry[]
  bookingPayments               BookingPayment[]
  processedBookingWebhookEvents ProcessedBookingWebhookEvent[]
}
```

No other existing model is touched. (The minted meeting is referenced by `Booking.meetingId` without a back-relation, so the `Meeting` model is unchanged — `BookingMeetingMinter` creates the 002 Meeting + occurrence + join links directly in-tx via raw PRISMA + the exported `JoinLinksService`.)

---

## 9. Append-only trigger (`migrations-extra`)

The append-only protection is **non-declarative SQL** (Prisma cannot express triggers — Article XVI), kept in `packages/database/prisma/migrations-extra/append_only.sql` and pasted into the migration tail:

```sql
DO $$
BEGIN
  IF to_regclass('public.processed_booking_webhook_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS processed_booking_webhook_event_no_update ON processed_booking_webhook_event';
    EXECUTE 'CREATE TRIGGER processed_booking_webhook_event_no_update BEFORE UPDATE ON processed_booking_webhook_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS processed_booking_webhook_event_no_delete ON processed_booking_webhook_event';
    EXECUTE 'CREATE TRIGGER processed_booking_webhook_event_no_delete BEFORE DELETE ON processed_booking_webhook_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
```

Only `processed_booking_webhook_event` is append-only. `bookable_page` / `availability_slot` / `booking` / `waitlist_entry` / `booking_payment` are MUTABLE (lifecycle status transitions) and deliberately NOT triggered. The reused `audit_append_only()` function `RAISE`s on any UPDATE/DELETE (the `consent_record` / `sso_login_event` precedent).

---

## 10. Migration & constraints

- One additive migration `packages/database/prisma/migrations/20260620161749_034_booking_and_payments/migration.sql` with the append-only trigger appended to its tail.
- `paymentMethodToken` is a token only and never logged/audited; the typed `booking-events.ts` constructors carry only ids/outcome/counts (PII-free by construction — FR-008).
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 034_booking_and_payments`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
