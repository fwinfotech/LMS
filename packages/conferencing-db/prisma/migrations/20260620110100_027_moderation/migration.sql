-- CreateEnum
CREATE TYPE "AbuseReportCategory" AS ENUM ('HARASSMENT', 'HATE_SPEECH', 'SEXUAL_CONTENT', 'SELF_HARM', 'SPAM', 'OTHER');

-- CreateEnum
CREATE TYPE "AbuseReportState" AS ENUM ('OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "HandRaiseState" AS ENUM ('RAISED', 'ACKNOWLEDGED', 'LOWERED', 'DISMISSED');

-- AlterEnum
ALTER TYPE "LobbyArrivalState" ADD VALUE 'EJECTED';

-- AlterTable
ALTER TABLE "ParticipantMediaState" ADD COLUMN     "ejectedAt" TIMESTAMP(3),
ADD COLUMN     "ejectedByAccountId" TEXT,
ADD COLUMN     "forceMutedAt" TIMESTAMP(3),
ADD COLUMN     "forceMutedByAccountId" TEXT;

-- CreateTable
CREATE TABLE "abuse_report" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "reporterResolvedIdentityKey" TEXT NOT NULL,
    "reporterAccountId" TEXT,
    "reporterGuestIdentityId" TEXT,
    "reporterParticipantId" TEXT,
    "reportedParticipantId" TEXT,
    "reportedResolvedIdentityKey" TEXT,
    "category" "AbuseReportCategory" NOT NULL,
    "note" TEXT,
    "reportState" "AbuseReportState" NOT NULL DEFAULT 'OPEN',
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "abuse_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "abuse_report_event" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "abuseReportId" TEXT NOT NULL,
    "actorAccountId" TEXT,
    "previousState" "AbuseReportState",
    "newState" "AbuseReportState" NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "abuse_report_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hand_raise_request" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "raiserResolvedIdentityKey" TEXT NOT NULL,
    "raiserAccountId" TEXT,
    "raiserGuestIdentityId" TEXT,
    "raiserParticipantId" TEXT,
    "state" "HandRaiseState" NOT NULL DEFAULT 'RAISED',
    "decidedByAccountId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "raisedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "loweredAt" TIMESTAMP(3),
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hand_raise_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hand_raise_event" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "handRaiseRequestId" TEXT NOT NULL,
    "actorAccountId" TEXT,
    "previousState" "HandRaiseState",
    "newState" "HandRaiseState" NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hand_raise_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "abuse_report_organizationId_meetingId_reportState_createdAt_idx" ON "abuse_report"("organizationId", "meetingId", "reportState", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "abuse_report_organizationId_reportState_idx" ON "abuse_report"("organizationId", "reportState");

-- CreateIndex
CREATE INDEX "abuse_report_event_organizationId_abuseReportId_createdAt_idx" ON "abuse_report_event"("organizationId", "abuseReportId", "createdAt");

-- CreateIndex
CREATE INDEX "hand_raise_request_organizationId_meetingId_state_raisedAt_idx" ON "hand_raise_request"("organizationId", "meetingId", "state", "raisedAt");

-- CreateIndex
CREATE INDEX "hand_raise_request_mediaSessionId_state_raisedAt_idx" ON "hand_raise_request"("mediaSessionId", "state", "raisedAt");

-- CreateIndex
-- PARTIAL unique: one LIVE (RAISED) raise per identity per session (feature 027,
-- FR-004). Prisma cannot express a partial unique, so it is hand-added here. A
-- concurrent/duplicate live raise → 23505 → P2002 → 409 HAND_ALREADY_RAISED.
-- Terminal rows (LOWERED/ACKNOWLEDGED/DISMISSED) are UNCONSTRAINED, so the same
-- identity may raise → lower → raise repeatedly without colliding on a prior row.
CREATE UNIQUE INDEX "hand_raise_request_one_live_raise"
  ON "hand_raise_request" ("mediaSessionId", "raiserResolvedIdentityKey")
  WHERE "state" = 'RAISED';

-- CreateIndex
CREATE INDEX "hand_raise_event_organizationId_handRaiseRequestId_createdA_idx" ON "hand_raise_event"("organizationId", "handRaiseRequestId", "createdAt");

-- AddForeignKey
ALTER TABLE "abuse_report" ADD CONSTRAINT "abuse_report_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "abuse_report_event" ADD CONSTRAINT "abuse_report_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "abuse_report_event" ADD CONSTRAINT "abuse_report_event_abuseReportId_fkey" FOREIGN KEY ("abuseReportId") REFERENCES "abuse_report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hand_raise_request" ADD CONSTRAINT "hand_raise_request_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hand_raise_event" ADD CONSTRAINT "hand_raise_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hand_raise_event" ADD CONSTRAINT "hand_raise_event_handRaiseRequestId_fkey" FOREIGN KEY ("handRaiseRequestId") REFERENCES "hand_raise_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 027 — in-meeting moderation controls. APPEND-ONLY at the DB level:
-- abuse_report (immutable evidence — the reportState lives in append-only
-- abuse_report_event), abuse_report_event (the review-history trail), and
-- hand_raise_event (the hand-raise lifecycle trail). UPDATE/DELETE are refused
-- via the shared audit_append_only() function (the audit_event/consent_record/
-- erasure_execution precedent). hand_raise_request is INTENTIONALLY MUTABLE (the
-- RAISED → ACKNOWLEDGED|LOWERED|DISMISSED lifecycle via per-row CAS) so it gets NO
-- trigger. The to_regclass guards mirror migrations-extra/append_only.sql (the
-- SOURCE OF TRUTH for `prisma migrate deploy`). APPEND-ONLY: never edit a shipped
-- statement.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.abuse_report') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS abuse_report_no_update ON abuse_report';
    EXECUTE 'CREATE TRIGGER abuse_report_no_update BEFORE UPDATE ON abuse_report
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS abuse_report_no_delete ON abuse_report';
    EXECUTE 'CREATE TRIGGER abuse_report_no_delete BEFORE DELETE ON abuse_report
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.abuse_report_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS abuse_report_event_no_update ON abuse_report_event';
    EXECUTE 'CREATE TRIGGER abuse_report_event_no_update BEFORE UPDATE ON abuse_report_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS abuse_report_event_no_delete ON abuse_report_event';
    EXECUTE 'CREATE TRIGGER abuse_report_event_no_delete BEFORE DELETE ON abuse_report_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.hand_raise_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS hand_raise_event_no_update ON hand_raise_event';
    EXECUTE 'CREATE TRIGGER hand_raise_event_no_update BEFORE UPDATE ON hand_raise_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS hand_raise_event_no_delete ON hand_raise_event';
    EXECUTE 'CREATE TRIGGER hand_raise_event_no_delete BEFORE DELETE ON hand_raise_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
