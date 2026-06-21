-- CreateEnum
CREATE TYPE "AiTranscriptionStatus" AS ENUM ('PENDING', 'ACTIVE', 'FINALIZED', 'FAILED', 'BLOCKED_NO_CONSENT', 'DELETED_BY_RETENTION');

-- CreateEnum
CREATE TYPE "AiTranscriptionEventType" AS ENUM ('CONSENT_GATE_DECISION', 'STARTED', 'FINALIZED', 'FAILED', 'BLOCKED_NO_CONSENT', 'SUMMARY_GENERATED', 'TRANSCRIPT_ACCESSED', 'RETENTION_DELETED', 'LEGAL_HOLD_SUPPRESSED');

-- CreateEnum
CREATE TYPE "AiSummaryType" AS ENUM ('GENERIC', 'SOAP_NOTE');

-- CreateEnum
CREATE TYPE "AiSummaryStatus" AS ENUM ('PENDING', 'FINALIZED', 'FAILED', 'BLOCKED_NO_CONSENT');

-- CreateTable
CREATE TABLE "AiTranscriptionSession" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "status" "AiTranscriptionStatus" NOT NULL DEFAULT 'PENDING',
    "consentGateOutcome" TEXT,
    "storageKey" TEXT,
    "contentHash" TEXT,
    "retentionDueAt" TIMESTAMP(3),
    "legalHold" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "deletionReason" TEXT,
    "startedByActorType" "AuditActorType" NOT NULL,
    "startedByAccountId" TEXT,
    "startedByGuestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "AiTranscriptionSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_transcription_event" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "transcriptionSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "eventType" "AiTranscriptionEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "consentOutcome" TEXT,
    "contentHash" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "ai_transcription_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiSummary" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "transcriptionSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "summaryType" "AiSummaryType" NOT NULL,
    "status" "AiSummaryStatus" NOT NULL DEFAULT 'PENDING',
    "storageKey" TEXT,
    "contentHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "AiSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiTranscriptionSession_organizationId_meetingId_createdAt_idx" ON "AiTranscriptionSession"("organizationId", "meetingId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "AiTranscriptionSession_organizationId_mediaSessionId_idx" ON "AiTranscriptionSession"("organizationId", "mediaSessionId");

-- CreateIndex
CREATE INDEX "AiTranscriptionSession_status_retentionDueAt_idx" ON "AiTranscriptionSession"("status", "retentionDueAt");

-- CreateIndex
CREATE INDEX "ai_transcription_event_organizationId_meetingId_createdAt_idx" ON "ai_transcription_event"("organizationId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_transcription_event_transcriptionSessionId_eventType_cre_idx" ON "ai_transcription_event"("transcriptionSessionId", "eventType", "createdAt");

-- CreateIndex
CREATE INDEX "AiSummary_organizationId_meetingId_createdAt_idx" ON "AiSummary"("organizationId", "meetingId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "AiSummary_transcriptionSessionId_summaryType_key" ON "AiSummary"("transcriptionSessionId", "summaryType");

-- AddForeignKey
ALTER TABLE "AiTranscriptionSession" ADD CONSTRAINT "AiTranscriptionSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTranscriptionSession" ADD CONSTRAINT "AiTranscriptionSession_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTranscriptionSession" ADD CONSTRAINT "AiTranscriptionSession_mediaSessionId_fkey" FOREIGN KEY ("mediaSessionId") REFERENCES "MediaSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_transcription_event" ADD CONSTRAINT "ai_transcription_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_transcription_event" ADD CONSTRAINT "ai_transcription_event_transcriptionSessionId_fkey" FOREIGN KEY ("transcriptionSessionId") REFERENCES "AiTranscriptionSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSummary" ADD CONSTRAINT "AiSummary_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSummary" ADD CONSTRAINT "AiSummary_transcriptionSessionId_fkey" FOREIGN KEY ("transcriptionSessionId") REFERENCES "AiTranscriptionSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSummary" ADD CONSTRAINT "AiSummary_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Feature 033 — AI consent & transcription. The ai_transcription_event ledger is
-- APPEND-ONLY at the DB level (FR-006/FR-008): it refuses ANY UPDATE/DELETE (reuse
-- audit_append_only's RAISE). Pasted from migrations-extra/append_only.sql so that
-- `prisma migrate deploy` reproduces it (Article XVI). ai_transcription_session +
-- AiSummary are MUTABLE (no trigger — the retention sweeper NULLs storageKey via a
-- guarded UPDATE; the summary has a PENDING→FINALIZED lifecycle).
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.ai_transcription_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS ai_transcription_event_no_update ON ai_transcription_event';
    EXECUTE 'CREATE TRIGGER ai_transcription_event_no_update BEFORE UPDATE ON ai_transcription_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS ai_transcription_event_no_delete ON ai_transcription_event';
    EXECUTE 'CREATE TRIGGER ai_transcription_event_no_delete BEFORE DELETE ON ai_transcription_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
