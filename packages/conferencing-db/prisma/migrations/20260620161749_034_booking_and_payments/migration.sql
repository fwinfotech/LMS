-- CreateEnum
CREATE TYPE "BookablePageStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'UNPUBLISHED');

-- CreateEnum
CREATE TYPE "AvailabilitySlotStatus" AS ENUM ('OPEN', 'HELD', 'BOOKED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'NO_SHOW', 'WAITLISTED');

-- CreateEnum
CREATE TYPE "WaitlistEntryStatus" AS ENUM ('ACTIVE', 'PROMOTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BookingPaymentKind" AS ENUM ('BOOKING_FEE', 'NO_SHOW_FEE', 'LATE_CANCEL_FEE');

-- CreateEnum
CREATE TYPE "BookingPaymentStatus" AS ENUM ('CREATED', 'PAID', 'FAILED', 'REFUNDED');

-- CreateTable
CREATE TABLE "bookable_page" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "practitionerAccountId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "BookablePageStatus" NOT NULL DEFAULT 'DRAFT',
    "durationMinutes" INTEGER NOT NULL,
    "priceMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "requirePaymentAtBooking" BOOLEAN NOT NULL DEFAULT false,
    "noShowFeeMinor" INTEGER NOT NULL DEFAULT 0,
    "lateCancelFeeMinor" INTEGER NOT NULL DEFAULT 0,
    "lateCancelWindowMinutes" INTEGER NOT NULL DEFAULT 60,
    "publishedAt" TIMESTAMP(3),
    "createdByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bookable_page_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "availability_slot" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bookablePageId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "status" "AvailabilitySlotStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "availability_slot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bookablePageId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "clientContactRef" TEXT,
    "status" "BookingStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "meetingId" TEXT,
    "priceMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "idempotencyKey" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "noShowAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waitlist_entry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "clientName" TEXT NOT NULL,
    "clientContactRef" TEXT,
    "status" "WaitlistEntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "promotedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "waitlist_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_payment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "kind" "BookingPaymentKind" NOT NULL DEFAULT 'BOOKING_FEE',
    "processorOrderRef" TEXT NOT NULL,
    "processorPaymentRef" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "BookingPaymentStatus" NOT NULL DEFAULT 'CREATED',
    "paymentMethodToken" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_booking_webhook_event" (
    "id" TEXT NOT NULL,
    "processor" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bookingId" TEXT,
    "bookingPaymentId" TEXT,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "processed_booking_webhook_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bookable_page_organizationId_status_idx" ON "bookable_page"("organizationId", "status");

-- CreateIndex
CREATE INDEX "bookable_page_organizationId_practitionerAccountId_idx" ON "bookable_page"("organizationId", "practitionerAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "bookable_page_organizationId_slug_key" ON "bookable_page"("organizationId", "slug");

-- CreateIndex
CREATE INDEX "availability_slot_organizationId_bookablePageId_status_idx" ON "availability_slot"("organizationId", "bookablePageId", "status");

-- CreateIndex
CREATE INDEX "availability_slot_organizationId_startsAt_idx" ON "availability_slot"("organizationId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "availability_slot_bookablePageId_startsAt_key" ON "availability_slot"("bookablePageId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "booking_slotId_key" ON "booking"("slotId");

-- CreateIndex
CREATE INDEX "booking_organizationId_status_idx" ON "booking"("organizationId", "status");

-- CreateIndex
CREATE INDEX "booking_organizationId_bookablePageId_status_idx" ON "booking"("organizationId", "bookablePageId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "booking_bookablePageId_idempotencyKey_key" ON "booking"("bookablePageId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "waitlist_entry_organizationId_slotId_status_position_idx" ON "waitlist_entry"("organizationId", "slotId", "status", "position");

-- CreateIndex
CREATE UNIQUE INDEX "waitlist_entry_slotId_position_key" ON "waitlist_entry"("slotId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "booking_payment_processorPaymentRef_key" ON "booking_payment"("processorPaymentRef");

-- CreateIndex
CREATE INDEX "booking_payment_organizationId_bookingId_idx" ON "booking_payment"("organizationId", "bookingId");

-- CreateIndex
CREATE INDEX "booking_payment_processorOrderRef_idx" ON "booking_payment"("processorOrderRef");

-- CreateIndex
CREATE INDEX "processed_booking_webhook_event_organizationId_appliedAt_idx" ON "processed_booking_webhook_event"("organizationId", "appliedAt");

-- CreateIndex
CREATE UNIQUE INDEX "processed_booking_webhook_event_processor_eventId_key" ON "processed_booking_webhook_event"("processor", "eventId");

-- AddForeignKey
ALTER TABLE "bookable_page" ADD CONSTRAINT "bookable_page_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "availability_slot" ADD CONSTRAINT "availability_slot_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "availability_slot" ADD CONSTRAINT "availability_slot_bookablePageId_fkey" FOREIGN KEY ("bookablePageId") REFERENCES "bookable_page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_bookablePageId_fkey" FOREIGN KEY ("bookablePageId") REFERENCES "bookable_page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "availability_slot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waitlist_entry" ADD CONSTRAINT "waitlist_entry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waitlist_entry" ADD CONSTRAINT "waitlist_entry_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "availability_slot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_payment" ADD CONSTRAINT "booking_payment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_payment" ADD CONSTRAINT "booking_payment_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processed_booking_webhook_event" ADD CONSTRAINT "processed_booking_webhook_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 034 — public booking + client payment COLLECTION. The
-- processed_booking_webhook_event ledger is the SEPARATE, exactly-once collection-webhook
-- evidence (DISJOINT from the SaaS ProcessedWebhookEvent) and is APPEND-ONLY at the DB
-- level (FR-002): it refuses ANY UPDATE/DELETE (reuse audit_append_only's RAISE — the
-- consent_record / sso_login_event / ai_transcription_event precedent). The @@unique(
-- processor, eventId) is the exactly-once primitive; this trigger makes the replay guard
-- tamper-evident. Pasted from migrations-extra/append_only.sql so `prisma migrate deploy`
-- reproduces it everywhere (Article XVI). APPEND-ONLY: never edit a shipped statement.
-- =============================================================================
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
