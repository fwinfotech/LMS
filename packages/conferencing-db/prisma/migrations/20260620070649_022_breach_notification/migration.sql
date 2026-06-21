-- CreateEnum
CREATE TYPE "BreachIncidentStatus" AS ENUM ('OPEN', 'ASSESSED', 'NOTIFYING', 'NOTIFIED', 'CLOSED');

-- CreateEnum
CREATE TYPE "BreachSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "BreachAudience" AS ENUM ('BOARD', 'PRINCIPAL');

-- CreateEnum
CREATE TYPE "BreachRecipientKind" AS ENUM ('BOARD', 'ACCOUNT', 'GUEST');

-- CreateEnum
CREATE TYPE "BreachNotificationStatus" AS ENUM ('RECORDED', 'DEDUPED', 'SUPPRESSED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'BREACH_BOARD_NOTICE';
ALTER TYPE "NotificationKind" ADD VALUE 'BREACH_PRINCIPAL_NOTICE';

-- CreateTable
CREATE TABLE "breach_incident" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "discoveredAt" TIMESTAMP(3) NOT NULL,
    "affectedDataClasses" TEXT[],
    "affectedMeetingIds" TEXT[],
    "affectedRecordingIds" TEXT[],
    "severity" "BreachSeverity" NOT NULL DEFAULT 'MEDIUM',
    "status" "BreachIncidentStatus" NOT NULL DEFAULT 'OPEN',
    "cohortAccountCount" INTEGER NOT NULL DEFAULT 0,
    "cohortGuestCount" INTEGER NOT NULL DEFAULT 0,
    "boardNotifiedAt" TIMESTAMP(3),
    "principalsNotifiedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "openedByAccountId" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "breach_incident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "breach_notification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "audience" "BreachAudience" NOT NULL,
    "recipientKind" "BreachRecipientKind" NOT NULL,
    "recipientAccountId" TEXT,
    "recipientGuestId" TEXT,
    "notificationLogId" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "status" "BreachNotificationStatus" NOT NULL,
    "reason" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "breach_notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "breach_incident_organizationId_status_createdAt_idx" ON "breach_incident"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "breach_incident_organizationId_reference_key" ON "breach_incident"("organizationId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "breach_notification_dedupeKey_key" ON "breach_notification"("dedupeKey");

-- CreateIndex
CREATE INDEX "breach_notification_organizationId_incidentId_idx" ON "breach_notification"("organizationId", "incidentId");

-- AddForeignKey
ALTER TABLE "breach_incident" ADD CONSTRAINT "breach_incident_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "breach_notification" ADD CONSTRAINT "breach_notification_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "breach_incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "breach_notification" ADD CONSTRAINT "breach_notification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 022 — Personal-Data Breach Notification ledger. The breach_notification
-- table is an APPEND-ONLY per-dispatch evidence record (compute-then-create, never
-- updated); UPDATE/DELETE are refused at the DB level (the audit_event / consent_record /
-- erasure_execution template; reuses audit_append_only()). breach_incident is
-- INTENTIONALLY mutable (the status lifecycle OPEN → ASSESSED → NOTIFYING → NOTIFIED →
-- CLOSED) so it gets NO trigger. The to_regclass guard makes this idempotent + safe to
-- re-run. Mirrors the migrations-extra/append_only.sql feature-022 block.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.breach_notification') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS breach_notification_no_update ON breach_notification';
    EXECUTE 'CREATE TRIGGER breach_notification_no_update BEFORE UPDATE ON breach_notification
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS breach_notification_no_delete ON breach_notification';
    EXECUTE 'CREATE TRIGGER breach_notification_no_delete BEFORE DELETE ON breach_notification
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
