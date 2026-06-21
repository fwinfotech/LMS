# Requirements Checklist: Public Booking + Client Payment Collection (034)

**Purpose**: Map every functional requirement + success criterion in [spec.md](../spec.md) to its SHIPPED status and the safety-invariant test that proves it. Feature 034 is built + merged to `main`; all items are DONE.

**Feature**: [spec.md](../spec.md) · **Plan**: [plan.md](../plan.md) · **Contracts**: [contracts/](../contracts/)

## Content Quality

- [x] No implementation details leak into the spec (behavior + named seams only)
- [x] Focused on practitioner / client value
- [x] All mandatory sections completed
- [x] Requirements are testable and unambiguous

## Functional requirements → status + proof

- [x] **FR-001** — A booked slot is reserved EXACTLY ONCE; no double-book under concurrency.
  - Shipped: `Booking.slotId @unique` (the no-double-book primitive) + `AvailabilitySlot @@unique([bookablePageId, startsAt])`; concurrent loser's P2002 → `409 SLOT_TAKEN` in `booking-public.service.ts`.
  - Proof: `apps/api/test/booking.e2e.spec.ts` — **`NO-DOUBLE-BOOK`** (two concurrent reserves → `[201, 409]`, exactly one Booking row).

- [x] **FR-002** — A paid booking is IDEMPOTENT on the payment ref.
  - Shipped: `BookingPayment.processorPaymentRef @unique` + `ProcessedBookingWebhookEvent @@unique([processor, eventId])`; both caught P2002 → `{ applied: false }` no-op in `booking-webhooks.service.ts`; the ledger is DB append-only (`processed_booking_webhook_event_no_update/_no_delete`).
  - Proof: `booking.e2e.spec.ts` — **`IDEMPOTENT-PAID`** (a signed `PAYMENT_SUCCEEDED` confirms once → one meeting; an identical replay → `applied: false`, same `meetingId`). Reserve-key idempotency proven by **`IDEMPOTENT-RESERVE`**.

- [x] **FR-003** — Tenant-isolated; the public surface resolves org from the slug, never a client org id.
  - Shipped: every row carries `organizationId`; the admin plane is `@OrgScoped` + `TenantPrismaService` + HOST own-scope; the public/webhook plane resolves org from `BookablePage.organizationId` (slug) / the mapped `BookingPayment`.
  - Proof: `booking.e2e.spec.ts` — **`TENANT-ISOLATED`** (org B never sees org A's pages; a forged slug → `404`); cross-cutting `apps/api/test/tenant-isolation-matrix.spec.ts` (`booking` row → `GET /orgs/{orgId}/booking/pages`).

- [x] **FR-004** — Default-deny on admin surfaces; AUDITOR read-only.
  - Shipped: `@RequirePermission('booking:read' | 'booking:manage')`; `booking:read` granted to Owner/Admin/Auditor (+Host own-scope), absent from `MUTATING_PERMISSIONS`; `booking:manage` to Owner/Admin (+Host own-scope), NOT held by AUDITOR (`packages/shared/src/rbac.ts`).
  - Proof: `booking.e2e.spec.ts` — **`DEFAULT-DENY`** (AUDITOR page-create → `403`; AUDITOR list → `200`); `packages/shared/src/rbac.test.ts` (the `booking:read/manage` matrix + MUTATING assertions).

- [x] **FR-005** — The public booking surface uses raw PRISMA (`@Public`), never `TenantPrismaService`.
  - Shipped: `BookingPublicService` / `BookingWebhooksService` are `@Injectable()` singletons with `@Inject(PRISMA)`; `BookingMeetingMinter` mints in-tx via the exported `JoinLinksService` (never the request-scoped `MeetingsService`).
  - Proof: `booking.e2e.spec.ts` — the `@Public` reserve/waitlist/webhook flows succeed without any session token (e.g. **`a no-payment page confirms immediately and mints a meeting`**).

- [x] **FR-006** — Fee policy is server-authoritative (`booking-fee.policy.ts`).
  - Shipped: pure `resolveBookingFee` — no-show charges `noShowFeeMinor`; late-cancel inside the window charges `lateCancelFeeMinor` (boundary inclusive); otherwise NONE. Read from the page server-side by `booking-admin.service.ts`.
  - Proof: `apps/api/src/booking/booking-fee.policy.test.ts` — `INVARIANT no-show charges…`, `INVARIANT late-cancel INSIDE the window…`, `INVARIANT cancel OUTSIDE the window charges nothing`, `the window boundary is inclusive`, zero-fee cases.

- [x] **FR-007** — Client→practitioner collection never touches the SaaS Subscription/Invoice path.
  - Shipped: SEPARATE `BookingPayment` ledger + SEPARATE `ProcessedBookingWebhookEvent` + SEPARATE `/booking/webhooks/:processor` route + SEPARATE `BOOKING_PAYMENT_WEBHOOK_SECRET` (`BookingWebhookSigner`); booking maps by `processorOrderRef`, SaaS by `processorSubscriptionRef` (disjoint). The local `PAYMENT_PROCESSOR_PORT` re-binding is a distinct instance (`booking.module.ts`).
  - Proof: `booking.e2e.spec.ts` — **`IDEMPOTENT-PAID`** drives the booking webhook end-to-end with the booking signer (`BookingWebhookSigner.sign`); a forged signature → `400` (**`a forged/bad webhook signature is refused`**), proving the disjoint secret.

- [x] **FR-008** — Every state change is audited (`booking.*`), PII-free, no card data.
  - Shipped: typed `booking-events.ts` constructors (ids/outcome/counts only); `BOOKING_ACTIONS` (14 actions) spread into `AuditRecorder.KNOWN_ACTIONS`; in-tx atomic emit; `paymentMethodToken` is a token only.
  - Proof: `apps/api/test/audit-pii-free-generalized.spec.ts` (the `BOOKING_ACTIONS` catalog is exercised with a forbidden-key payload → scrubbed); the e2e flows each drive an audited transition.

## Success criteria → status

- [x] **Concurrency test proves single winner** — `booking.e2e.spec.ts` `NO-DOUBLE-BOOK`.
- [x] **Idempotency test proves single application** — `booking.e2e.spec.ts` `IDEMPOTENT-PAID` + `IDEMPOTENT-RESERVE`.
- [x] **Tenant + default-deny + waitlist + fee tests green** — `TENANT-ISOLATED`, `DEFAULT-DENY`, `WAITLIST-FIFO` (e2e) + `booking-fee.policy.test.ts`.
- [x] **Full gate green with openapi + api-client regenerated** — `pnpm gate` (typecheck/lint/test/build/gate:security); `packages/api-client/src/schema.ts` regenerated + committed.

## Non-goals / flagged follow-ups (per spec; deliberately NOT shipped)

- [ ] LIVE Razorpay collection + hosted checkout — deferred behind `PAYMENT_PROCESSOR_PORT` (mock only); operational swap, no interface change.
- [ ] `@Cron` no-show / HELD-slot-expiry sweeper — env key `BOOKING_FEE_SWEEP_ENABLED` (default false); explicit admin no-show ships first. The `HELD` slot status + `REFUNDED` payment status are declared for this follow-up.
- [ ] Client-facing booking notifications (016/025) + refunds — flagged, not built.

## Notes

- `Booking.status = WAITLISTED` is declared in the enum but the shipped overflow path uses the separate `WaitlistEntry` model; the enum value is reserved.
- `booking.action_denied` is registered in `BOOKING_ACTIONS` for default-deny attribution; the routine `access.denied` is emitted by the shared guard chain.
