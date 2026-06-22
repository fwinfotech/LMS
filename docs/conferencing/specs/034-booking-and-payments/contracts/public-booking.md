# Contract — Public Booking Surface (034, `@Public`)

`apps/api/src/booking/booking-public.controller.ts` — `@Controller('booking')`, `@ApiTags('booking')`. NO auth; the org is resolved server-side from the path slug, never from the client. NON-request-scoped raw PRISMA (`BookingPublicService` / `BookingWebhooksService`).

---

## GET `/booking/{slug}` — resolve a published page + its open slots

- **Auth:** `@Public`. `200 OK`.
- **Path:** `slug: string`.
- **Request body:** none.
- **Response** `PublicBookablePageDto`:
  ```jsonc
  { "slug": "string", "title": "string", "description": "string | null",
    "durationMinutes": 50, "priceMinor": 150000, "currency": "INR",
    "requirePaymentAtBooking": true,
    "openSlots": [ { "id": "uuid", "startsAt": "ISO-8601" } ] }  // OPEN slots only, startsAt asc
  ```
- **Errors:** `404 BOOKING_PAGE_NOT_FOUND` — no PUBLISHED page at this slug (forged / DRAFT / UNPUBLISHED; indistinguishable, no leak).

---

## POST `/booking/{slug}/reserve` — reserve an open slot (exactly-once)

- **Auth:** `@Public`. `201 Created`.
- **Path:** `slug: string`.
- **Request** `ReserveBookingRequestDto`:
  | Field | Type | Required | Constraints |
  | --- | --- | --- | --- |
  | `slotId` | string | yes | length 1–64 (the open slot) |
  | `clientName` | string | yes | length 1–80 (display name — the ONLY required identity field) |
  | `clientContactRef` | string | no | length 0–200 (opaque label; never raw PII) |
  | `idempotencyKey` | string | yes | length 1–200 (replays return the same booking) |
- **Response** `ReserveBookingResponseDto`:
  ```jsonc
  { "bookingId": "uuid",
    "status": "PENDING_PAYMENT" | "CONFIRMED",
    "order": { "orderId": "string", "amountMinor": 150000, "currency": "INR" } | null }
  ```
  - Payment required (`requirePaymentAtBooking && priceMinor > 0`) → `PENDING_PAYMENT` + an `order` (a `BookingPayment` `BOOKING_FEE`/`CREATED` is created). Otherwise → `CONFIRMED` + `order: null` (meeting minted in-tx).
  - A replay of the same `(slug, idempotencyKey)` returns the existing booking (and its open order when still pending).
- **Errors:** `404 BOOKING_PAGE_NOT_FOUND`; `404 BOOKING_NOT_FOUND` (no such slot on this page); `409 SLOT_TAKEN` (slot not OPEN, or a concurrent reserve won the `Booking.slotId @unique` race → caught P2002).

---

## POST `/booking/{slug}/waitlist` — join the FIFO waitlist

- **Auth:** `@Public`. `201 Created`.
- **Path:** `slug: string`.
- **Request** `WaitlistRequestDto`:
  | Field | Type | Required | Constraints |
  | --- | --- | --- | --- |
  | `slotId` | string | yes | length 1–64 (the taken slot) |
  | `clientName` | string | yes | length 1–80 |
  | `clientContactRef` | string | no | length 0–200 |
- **Response** `WaitlistResponseDto`: `{ "waitlistEntryId": "uuid", "position": 1 }` (FIFO, 1-based).
- **Errors:** `404 BOOKING_PAGE_NOT_FOUND`; `404 BOOKING_NOT_FOUND` (no such slot); `409 SLOT_TAKEN` (the waitlist position race did not settle after 5 retries).

---

## POST `/booking/webhooks/{processor}` — inbound client payment-collection webhook

- **Auth:** `@Public`. `200 OK`. SEPARATE pipeline from the SaaS `/billing/webhooks` (FR-007).
- **Path:** `processor: string` (example `razorpay`; any other value → `404 NOT_FOUND`).
- **Header:** `x-booking-webhook-signature: <hex HMAC-SHA256>` over the EXACT raw body with `BOOKING_PAYMENT_WEBHOOK_SECRET` (fail-closed; empty/mismatch rejected before any logic).
- **Request body** (Zod `bookingWebhookEventSchema`, `.strict()`):
  ```jsonc
  { "id": "string", "type": "string", "created_at": 1700000000,
    "payload": { "orderRef": "string", "paymentRef": "string",
                 "amountMinor": 150000, "paymentMethodToken": "tok_…" } }  // last two optional
  ```
  Recognized `type`: `PAYMENT_SUCCEEDED` (confirm + mint for a `BOOKING_FEE`), `PAYMENT_FAILED` (payment → FAILED); any other type is recorded processed but applies nothing.
- **Response** `WebhookAckDto`: `{ "received": true, "applied": true | false, "eventId": "string" }`.
  - `applied: true` — first application (payment PAID, booking CONFIRMED, meeting minted, all in-tx).
  - `applied: false` — a duplicate `(processor, eventId)` or duplicate `processorPaymentRef` → idempotent no-op (the tx aborted on P2002).
- **Errors:** `400 BOOKING_WEBHOOK_VALIDATION_FAILED` (bad/empty signature, malformed JSON, failed Zod); `404 BOOKING_NOT_FOUND` (unmappable `orderRef` — also audited `booking.webhook_rejected`); `404 NOT_FOUND` (unknown processor).
