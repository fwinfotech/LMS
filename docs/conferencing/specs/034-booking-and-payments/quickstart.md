# Quickstart: Public Booking + Client Payment Collection (034)

How to exercise feature 034 locally via its REAL endpoints. All payment connectivity is **mock/no-live**: the locally re-provided `MockRazorpayAdapter` mints deterministic `mock_order_*` refs and the collection webhook is verified with a SEPARATE HMAC secret — no live Razorpay, no live charge. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies.

Two surfaces:
- **`@Public` booking surface** — `apps/api/src/booking/booking-public.controller.ts`, base `/booking`. No auth; org resolved FROM the path slug.
- **Admin control plane** — `apps/api/src/booking/booking-admin.controller.ts`, base `/orgs/{orgId}/booking`, `@OrgScoped() + @RequirePermission('booking:read' | 'booking:manage')`.

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (Postgres 17). See `memory/local-db-setup.md`.
- From repo root: `pnpm install` (regenerates the Prisma client).
- `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 034_booking_and_payments
```
Adds `BookablePage`, `AvailabilitySlot`, `Booking`, `WaitlistEntry`, `BookingPayment`, `ProcessedBookingWebhookEvent` + their enums + the `Organization` back-relations, plus the append-only trigger on `processed_booking_webhook_event` (migration tail). Migration dir: `packages/database/prisma/migrations/20260620161749_034_booking_and_payments/`.

## 2. Configure env (mock/no-live defaults)

All have safe dev defaults (see `apps/api/src/config/env.ts`):
```
BOOKING_PAYMENT_WEBHOOK_SECRET=booking-webhook-secret-dev   # DISJOINT from WEBHOOK_SIGNING_SECRET (FR-007)
BOOKING_FEE_SWEEP_ENABLED=false                             # the no-show/hold-expiry sweeper is a flagged follow-up
BOOKING_DEFAULT_LATE_CANCEL_WINDOW_MIN=60
```

## 3. Regenerate the API contract + client (after controllers exist)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```

## 4. Practitioner: create + publish a bookable page (US1, `booking:manage`)

As an Owner/Admin or a HOST (own-scope):

1. `POST /orgs/{orgId}/booking/pages` — `booking:manage`
   ```jsonc
   { "slug": "therapy-1on1", "title": "Therapy 1:1", "description": "50-min session",
     "durationMinutes": 50, "priceMinor": 150000, "requirePaymentAtBooking": true,
     "noShowFeeMinor": 50000, "lateCancelFeeMinor": 25000, "lateCancelWindowMinutes": 1440 }
   ```
   → `201` `{ id, slug, title, status: "PUBLISHED", practitionerAccountId, durationMinutes, priceMinor, requirePaymentAtBooking }`. (Create ships the page PUBLISHED.)
2. Open slots: `POST /orgs/{orgId}/booking/pages/{pageId}/slots` `{ "startsAt": ["2026-07-01T10:00:00.000Z", "2026-07-01T11:00:00.000Z"] }` → `201` `{ slots: [{ id, startsAt, status: "OPEN" }, …] }`. Idempotent per (page, startsAt) — a duplicate start time is skipped.
3. (Idempotent toggles) `POST …/pages/{pageId}/publish` and `POST …/pages/{pageId}/unpublish` → `200` the page DTO.
4. Close an OPEN slot: `POST …/pages/{pageId}/slots/{slotId}/close` → `200` `{ id, startsAt, status: "CANCELLED" }`. Closing a BOOKED slot → `409 BOOKING_INVALID_STATE`.

## 5. Client (public): view a page + book a slot (US2)

1. `GET /booking/{slug}` (`@Public`) → `200` `{ slug, title, description, durationMinutes, priceMinor, currency, requirePaymentAtBooking, openSlots: [{ id, startsAt }] }`. **Only OPEN slots** are listed. A forged/unpublished slug → `404 BOOKING_PAGE_NOT_FOUND` (no leak).
2. Reserve: `POST /booking/{slug}/reserve` (`@Public`)
   ```jsonc
   { "slotId": "<open-slot-id>", "clientName": "Asha", "clientContactRef": "ref-opaque", "idempotencyKey": "client-key-1" }
   ```
   - **Payment required** (`requirePaymentAtBooking && priceMinor > 0`) → `201` `{ bookingId, status: "PENDING_PAYMENT", order: { orderId, amountMinor, currency } }`. A `BookingPayment` (`BOOKING_FEE`, `CREATED`) is created.
   - **No payment required** → `201` `{ bookingId, status: "CONFIRMED", order: null }` — the meeting is minted immediately in-tx.
3. **Idempotent replay** (same `idempotencyKey`) → returns the SAME `bookingId` (and the open order when still pending), never a second booking.

## 6. Client (public): pay → confirm via the collection webhook (US2/US5)

The collection processor calls back. The signature is HMAC-SHA256 over the EXACT raw body using `BOOKING_PAYMENT_WEBHOOK_SECRET` (the test helper is `BookingWebhookSigner.sign(rawBody)`):

1. `POST /booking/webhooks/razorpay` (`@Public`) with header `x-booking-webhook-signature: <hmac>` and body
   ```jsonc
   { "id": "evt_1", "type": "PAYMENT_SUCCEEDED", "created_at": 1700000000,
     "payload": { "orderRef": "<processorOrderRef>", "paymentRef": "pay_1" } }
   ```
   → `200` `{ received: true, applied: true, eventId: "evt_1" }`. In one tx: `ProcessedBookingWebhookEvent` inserted, `BookingPayment` → PAID (`processorPaymentRef` set), `Booking` → CONFIRMED + `meetingId` minted.
2. **Replay** the identical signed event → `200` `{ received: true, applied: false, eventId: "evt_1" }` (exactly-once: the duplicate `(processor, eventId)` / `processorPaymentRef` aborts the tx → no-op, no second meeting).
3. A `PAYMENT_FAILED` event → the `BookingPayment` is marked FAILED (no confirm/mint).

## 7. Client (public): join the waitlist (US3)

When a slot is already taken: `POST /booking/{slug}/waitlist` `{ "slotId": "<taken-slot-id>", "clientName": "Bilal" }` → `201` `{ waitlistEntryId, position }` (FIFO, 1-based). A position race retries (`@@unique([slotId, position])`).

## 8. Practitioner/admin: reads + fee verdicts (US4)

- `GET /orgs/{orgId}/booking/pages` — `booking:read` → the org's pages (HOST sees only own).
- `GET /orgs/{orgId}/booking/pages/{pageId}/bookings` — `booking:read` → `{ items: [{ id, slotId, clientName, status, meetingId, priceMinor }] }` (newest-first).
- `GET /orgs/{orgId}/booking/pages/{pageId}/waitlist` — `booking:read` → `{ items: [{ id, slotId, position, clientName, status }] }` (ACTIVE only, FIFO).
- No-show: `POST …/pages/{pageId}/bookings/{bookingId}/no-show` — `booking:manage` → `200` `{ bookingId, status: "NO_SHOW", feeKind: "NO_SHOW_FEE" | "NONE", feeAmountMinor }`. Charges `noShowFeeMinor` (server-authoritative) into a SEPARATE `BookingPayment`. Only a CONFIRMED booking can be marked → else `409 BOOKING_INVALID_STATE`.
- Cancel: `POST …/pages/{pageId}/bookings/{bookingId}/cancel` — `booking:manage` → `200` `{ bookingId, status: "CANCELLED", feeKind: "LATE_CANCEL_FEE" | "NONE", feeAmountMinor }`. Charges the late-cancel fee ONLY inside the window; releases the slot back to OPEN; promotes the FIFO waitlist head to PROMOTED.

## 9. Key guard / negative cases

- **NO-DOUBLE-BOOK:** two concurrent `POST /booking/{slug}/reserve` for one slot → exactly one `201`, the other `409 SLOT_TAKEN` (one Booking row). [`Booking.slotId @unique`]
- **DEFAULT-DENY:** an AUDITOR `POST /orgs/{orgId}/booking/pages` → `403`; an AUDITOR `GET …/booking/pages` → `200` (read-only). A caller without `booking:*` → `403`.
- **TENANT-ISOLATED:** org B's `GET /orgs/{orgIdB}/booking/pages` never returns org A's pages; a foreign `:orgId` / a page outside a HOST's own-scope → `404` (indistinguishable from nonexistent).
- **FAIL-CLOSED WEBHOOK:** `POST /booking/webhooks/razorpay` with a bad/empty `x-booking-webhook-signature` → `400 BOOKING_WEBHOOK_VALIDATION_FAILED` (before any logic). An unmappable `orderRef` → `404 BOOKING_NOT_FOUND` (and a `booking.webhook_rejected` audit). An unknown processor path segment → `404 NOT_FOUND`.

## 10. Run the gates (all green before report)

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck && pnpm -r lint && pnpm -r build
pnpm -r --workspace-concurrency=1 test
```
Targeted spec files: `apps/api/test/booking.e2e.spec.ts` (the safety invariants — no-double-book, idempotent reserve, idempotent paid, tenant, default-deny, waitlist, fail-closed webhook), `apps/api/src/booking/booking-fee.policy.test.ts` (the pure fee math), plus the cross-cutting `apps/api/test/tenant-isolation-matrix.spec.ts` (`booking` row → `GET /orgs/{orgId}/booking/pages`).
