T001 schema.prisma: add BookablePage, AvailabilitySlot, Booking, WaitlistEntry, BookingPayment, ProcessedBookingWebhookEvent + Organization back-relations + @@map/@@unique/@@index. [P]
T002 migrate dev --create-only --name 034_booking_and_payments; add processed_booking_webhook_event append-only trigger to migration.sql + migrations-extra/append_only.sql (to_regclass DO block reusing audit_append_only); migrate dev.
T003 packages/shared/src/audit.ts: BOOKING_ACTIONS const (14 actions) + BookingAction type + add to AuditEventInput.action union.
T004 packages/shared/src/index.ts: re-export BOOKING_ACTIONS + BookingAction.
T005 audit-recorder.service.ts: import + spread ...BOOKING_ACTIONS into KNOWN_ACTIONS.
T006 packages/shared/src/rbac.ts: add booking:read (OWNER/ADMIN/HOST/AUDITOR) + booking:manage (OWNER/ADMIN/HOST) to PERMISSIONS + ROLE_PERMISSIONS + MUTATING_PERMISSIONS(manage). [depends T003-free]
T007 packages/shared/src/rbac.test.ts: EXPECTED_MATRIX rows + MUTATING/read-only assertions mirroring attendance:read/manage.
T008 config/env.ts: BOOKING_PAYMENT_WEBHOOK_SECRET, BOOKING_FEE_SWEEP_ENABLED, BOOKING_DEFAULT_LATE_CANCEL_WINDOW_MIN (schema + ApiEnv + mapping).
T009 booking-events.ts: typed PII-free event constructors (billing-events mirror).
T010 dto/booking.dto.ts: class-validator + @ApiProperty(type:) DTOs + Zod webhook schema reuse.
T011 booking-fee.policy.ts: pure fee resolver + its unit test. [P]
T012 booking-public.service.ts: exactly-once reserve (slotId @unique + P2002->409), waitlist enqueue, createOrder via PAYMENT_PROCESSOR_PORT, audits.
T013 booking-webhooks.service.ts: fail-closed exactly-once collection pipeline; on success -> BookingPayment PAID + Booking CONFIRMED + mint meeting in-tx (raw PRISMA + JoinLinksService) + audit; P2002 no-op; idempotent on processorPaymentRef.
T014 booking-public.controller.ts: @Public raw-PRISMA GET/:slug, POST reserve/waitlist/webhooks.
T015 booking-admin.service.ts: REQUEST-scoped, TenantPrismaService + RequestActor; publish/open/close; no-show + late-cancel fee charge; waitlist FIFO promotion on cancel; MeetingsService.create on confirm; audits + own-scope for HOST.
T016 booking-admin.controller.ts: @OrgScoped + @RequirePermission surfaces.
T017 booking-fee.sweeper.ts (OPTIONAL): @Cron gated on BOOKING_FEE_SWEEP_ENABLED + sweepDueNoShows()/release-expired-holds; directly invokable. [flagged follow-up if descoped]
T018 booking.module.ts: wire providers/controllers/imports + local PAYMENT_PROCESSOR_PORT binding; register in app.module.ts.
T019 test/booking.e2e.spec.ts: concurrency, idempotency, tenant, default-deny, waitlist, fee, public-surface, audit-coverage invariants.
T020 openapi:emit + api-client generate; run full gate.