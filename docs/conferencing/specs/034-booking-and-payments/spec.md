# Feature 034 — Public Booking + Client Payment Collection

## Summary
A practitioner publishes a public bookable scheduling page; a client books an open slot (no account — display name only, the guest precedent), optionally paying at booking; an exactly-once reservation prevents double-booking under concurrency; a FIFO waitlist captures overflow; a no-show / late-cancel fee policy charges the client via the 015 Razorpay PaymentProcessorPort (mock/test). On confirmation the booking mints a 002 meeting (host + participant join links). This is client->practitioner payment COLLECTION, kept strictly distinct from the existing org->VideoMeet SaaS subscription billing (separate ledger + separate webhook pipeline).

## User stories
- US1 (practitioner): create + publish a BookablePage with availability, price, and fee policy (booking:manage; HOST own-scope).
- US2 (client, public): view a published page's open slots and book one; pay at booking when required; on payment success the slot is CONFIRMED and a meeting + join link is issued.
- US3 (client, public): when a slot is taken, join the waitlist (FIFO); a cancellation promotes the head of the waitlist.
- US4 (practitioner/admin): mark a no-show or process a late-cancel and charge the configured fee; view bookings + waitlist (booking:read).
- US5 (system): the inbound payment-collection webhook is signature-verified, validated, mapped to its BookingPayment by processorOrderRef, and applied exactly-once.

## Functional requirements
- FR-001 A booked slot is reserved EXACTLY ONCE — no double-book under concurrency (Booking.slotId @unique; AvailabilitySlot @@unique([bookablePageId, startsAt])).
- FR-002 A paid booking is IDEMPOTENT on the payment ref (BookingPayment.processorPaymentRef @unique + ProcessedBookingWebhookEvent unique(processor,eventId)).
- FR-003 Tenant-isolated: every row carries organizationId; admin queries are tenant-scoped; the public surface resolves org from the path slug, never a client org id.
- FR-004 Default-deny on admin surfaces (@RequirePermission); AUDITOR read-only.
- FR-005 The public booking surface uses raw PRISMA (@Public), never TenantPrismaService.
- FR-006 Fee policy is server-authoritative (booking-fee.policy.ts): late-cancel inside the window charges lateCancelFee; no-show charges noShowFee; otherwise nothing.
- FR-007 Client->practitioner collection never touches the SaaS Subscription/Invoice path.
- FR-008 Every state change is audited (booking.*), PII-free, no card data.

## Non-goals / follow-ups (flagged, not dropped)
- LIVE Razorpay collection + hosted checkout (behind PAYMENT_PROCESSOR_PORT, mock tonight).
- @Cron no-show / HELD-slot-expiry sweeper (explicit admin no-show ships first).
- Client-facing booking notifications (016/025 NotificationPort, no-live-send) and refunds.

## Success criteria
- Concurrency test proves single winner; idempotency test proves single application; tenant + default-deny + waitlist + fee tests green; full gate green (typecheck/lint/test/build) with openapi + api-client regenerated.