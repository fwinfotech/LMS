# Plan — 034-booking-and-payments

## Tech / structure
NestJS 11 ESM owned module apps/api/src/booking (BillingModule/MeetingsModule sibling). Reuses RbacModule (TenantPrismaService, @OrgScoped, @RequirePermission, privileged-MFA gate), AuthModule (TokenService), AuditModule (AuditRecorder), MeetingsModule (MeetingsService + JoinLinksService, both exported), and the 015 PaymentProcessorPort/MockRazorpayAdapter (re-provided locally). Postgres 17 @ 5434.

## Control-plane vs external-effect split
ALL of booking/payment-collection state (pages, slots, reservation, waitlist, fee policy, payment ledger, meeting minting) is control-plane — buildable + gate-green tonight with the deterministic mock processor. The ONLY external-reality is live client payment collection, which already lives behind PAYMENT_PROCESSOR_PORT; going live is an operational swap with no interface change (015 precedent). No live SFU/media is involved.

## Module wiring (acyclic)
booking -> { rbac, auth, audit, meetings, billing }. One-way only. Re-provide MockRazorpayAdapter + { provide: PAYMENT_PROCESSOR_PORT, useExisting: MockRazorpayAdapter } locally so we do not modify BillingModule's exports. Register BookingModule in app.module.ts.

## Request-scope discipline
- Public + webhook + sweeper paths: NON-request-scoped, raw @Inject(PRISMA); mint meetings/join links directly in-tx (materialization.sweeper precedent) + JoinLinksService.issue.
- Admin path: @Injectable({scope: Scope.REQUEST}), TenantPrismaService + RequestActor; may call the request-scoped MeetingsService.create.

## Shared changes (additive)
audit.ts BOOKING_ACTIONS + union + index re-export + recorder KNOWN_ACTIONS spread; rbac.ts booking:read/booking:manage (+ rbac.test.ts mirror of attendance:read/manage); env.ts 3 keys; schema.prisma 6 models + append-only trigger for the webhook ledger.

## Migration
prisma migrate dev --create-only --name 034_booking_and_payments; hand-add the processed_booking_webhook_event append-only trigger to migration.sql + append_only.sql; prisma migrate dev; pnpm --filter @repo/api-client generate after DTO/controller emit.

## Gate
pnpm -r typecheck && lint && build && test, openapi:emit + api-client generate before test.