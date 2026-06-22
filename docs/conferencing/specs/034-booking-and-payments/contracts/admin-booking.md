# Contract — Admin Control Plane (034, `@OrgScoped`)

`apps/api/src/booking/booking-admin.controller.ts` — `@Controller('orgs/:orgId/booking')`, `@ApiTags('booking')`. Every route is `@OrgScoped()` (binds `{orgId}` to the actor's ACTIVE membership; foreign `:orgId` → `404`) + `@RequirePermission(...)` (default-deny). Request-scoped `BookingAdminService` over `TenantPrismaService`; a HOST is narrowed to its OWN pages (`practitionerAccountId === actor.accountId`). `{orgId}` / `{pageId}` / `{slotId}` / `{bookingId}` are all `uuid`.

---

## Pages (US1)

### POST `/orgs/{orgId}/booking/pages` — create + publish a page
- **Permission:** `booking:manage`. `201 Created`.
- **Request** `CreateBookablePageRequestDto`:
  | Field | Type | Required | Constraints |
  | --- | --- | --- | --- |
  | `slug` | string | yes | 1–100, lowercase alphanumeric + hyphens (`^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$`) |
  | `title` | string | yes | 1–200 |
  | `description` | string | no | 0–2000 |
  | `durationMinutes` | int | yes | 1–1440 |
  | `priceMinor` | int | yes | ≥ 0 (paise) |
  | `requirePaymentAtBooking` | boolean | yes | — |
  | `noShowFeeMinor` | int | yes | ≥ 0 |
  | `lateCancelFeeMinor` | int | yes | ≥ 0 |
  | `lateCancelWindowMinutes` | int | yes | 0–10080 |
- **Response** `BookablePageAdminDto`: `{ id, slug, title, status, practitionerAccountId, durationMinutes, priceMinor, requirePaymentAtBooking }` (`status` ∈ `DRAFT | PUBLISHED | UNPUBLISHED`; created PUBLISHED).
- **Errors:** `409 BOOKING_INVALID_STATE` (slug already exists in this org — `@@unique([organizationId, slug])`); `403 PERMISSION_DENIED`.

### GET `/orgs/{orgId}/booking/pages` — list pages
- **Permission:** `booking:read`. `200 OK`. Response: `BookablePageAdminDto[]` (newest-first; HOST sees only own pages).

### POST `/orgs/{orgId}/booking/pages/{pageId}/publish` — publish (idempotent)
- **Permission:** `booking:manage`. `200 OK`. Response: `BookablePageAdminDto`. Already PUBLISHED → no-op return.

### POST `/orgs/{orgId}/booking/pages/{pageId}/unpublish` — unpublish (idempotent)
- **Permission:** `booking:manage`. `200 OK`. Response: `BookablePageAdminDto`. Already UNPUBLISHED → no-op return.

Both → `404 BOOKING_PAGE_NOT_FOUND` for a foreign / other-host page.

---

## Slots (US1)

### POST `/orgs/{orgId}/booking/pages/{pageId}/slots` — open slots (idempotent per start)
- **Permission:** `booking:manage`. `201 Created`.
- **Request** `OpenSlotsRequestDto`: `{ "startsAt": ["ISO-8601", …] }` — 1–200 ISO-8601 date-times.
- **Response** `OpenSlotsResponseDto`: `{ "slots": [ { "id", "startsAt", "status": "OPEN" } ] }`. A duplicate start time (`@@unique([bookablePageId, startsAt])`) is silently skipped (idempotent).
- **Errors:** `404 BOOKING_PAGE_NOT_FOUND`.

### POST `/orgs/{orgId}/booking/pages/{pageId}/slots/{slotId}/close` — close an OPEN slot
- **Permission:** `booking:manage`. `200 OK`.
- **Response** `SlotAdminDto`: `{ id, startsAt, status }` (`status` ∈ `OPEN | HELD | BOOKED | CANCELLED`; here → `CANCELLED`). Already CANCELLED → no-op.
- **Errors:** `404 BOOKING_NOT_FOUND` (no such slot); `409 BOOKING_INVALID_STATE` (a non-OPEN slot, e.g. BOOKED, cannot be closed).

---

## Reads (US4)

### GET `/orgs/{orgId}/booking/pages/{pageId}/bookings` — list bookings (newest-first)
- **Permission:** `booking:read`. `200 OK`.
- **Response** `BookingListResponseDto`: `{ "items": [ { id, slotId, clientName, status, meetingId, priceMinor } ] }` (`status` ∈ `PENDING_PAYMENT | CONFIRMED | CANCELLED | NO_SHOW | WAITLISTED`).

### GET `/orgs/{orgId}/booking/pages/{pageId}/waitlist` — list the ACTIVE waitlist (FIFO)
- **Permission:** `booking:read`. `200 OK`.
- **Response** `WaitlistListResponseDto`: `{ "items": [ { id, slotId, position, clientName, status } ] }` (ACTIVE only, ordered by slot then position; `status` ∈ `ACTIVE | PROMOTED | CANCELLED`).

Both → `404 BOOKING_PAGE_NOT_FOUND` for a foreign / other-host page.

---

## Fee verdicts (US4) — server-authoritative (`booking-fee.policy.ts`)

### POST `/orgs/{orgId}/booking/pages/{pageId}/bookings/{bookingId}/no-show`
- **Permission:** `booking:manage`. `200 OK`. Marks the booking `NO_SHOW` and charges `noShowFeeMinor` (when > 0) into a SEPARATE `BookingPayment` (`NO_SHOW_FEE`).
- **Response** `ChargeFeeResponseDto`: `{ "bookingId", "status": "NO_SHOW", "feeKind": "NO_SHOW_FEE" | "NONE", "feeAmountMinor": 50000 }`.
- **Errors:** `409 BOOKING_INVALID_STATE` (only a CONFIRMED booking can be marked no-show); `404 BOOKING_NOT_FOUND`.

### POST `/orgs/{orgId}/booking/pages/{pageId}/bookings/{bookingId}/cancel`
- **Permission:** `booking:manage`. `200 OK`. Marks the booking `CANCELLED`, **releases the slot back to OPEN**, charges `lateCancelFeeMinor` ONLY when inside the late-cancel window, and **promotes the FIFO waitlist head** (lowest ACTIVE position → PROMOTED).
- **Response** `ChargeFeeResponseDto`: `{ "bookingId", "status": "CANCELLED", "feeKind": "LATE_CANCEL_FEE" | "NONE", "feeAmountMinor": 25000 }`.
- **Errors:** `409 BOOKING_INVALID_STATE` (already CANCELLED / NO_SHOW); `404 BOOKING_NOT_FOUND`.

---

## Fee policy (the verdict math)

`resolveBookingFee({ action, slotStartsAt, now, noShowFeeMinor, lateCancelFeeMinor, lateCancelWindowMinutes })` (pure):
- `NO_SHOW` → `{ NO_SHOW_FEE, noShowFeeMinor }` when `noShowFeeMinor > 0`, else `{ NONE, 0 }`.
- `CANCEL` → `{ LATE_CANCEL_FEE, lateCancelFeeMinor }` only when `now >= slotStartsAt - lateCancelWindowMinutes` (boundary inclusive) and `lateCancelFeeMinor > 0`, else `{ NONE, 0 }`.

A charged fee always lands in a SEPARATE `BookingPayment` row + a processor order via the LOCAL `PAYMENT_PROCESSOR_PORT` — never the SaaS Invoice path (FR-007).
