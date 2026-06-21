-- CreateEnum
CREATE TYPE "RecordingStatus" AS ENUM ('PENDING', 'ACTIVE', 'FINALIZED', 'FAILED', 'DELETED_BY_RETENTION');

-- CreateEnum
CREATE TYPE "RecordingStopReason" AS ENUM ('HOST_STOPPED', 'HOST_DISCONNECT', 'SESSION_ENDED', 'EGRESS_FAILED', 'SYSTEM');

-- CreateEnum
CREATE TYPE "RecordingAccessCapability" AS ENUM ('VIEW', 'DOWNLOAD');

-- CreateEnum
CREATE TYPE "RecordingAccessEventType" AS ENUM ('URL_ISSUED', 'VIEWED', 'DOWNLOADED', 'ACCESS_DENIED');

-- CreateEnum
CREATE TYPE "RecordingLifecycleEventType" AS ENUM ('STARTED', 'STOPPED', 'FINALIZED', 'FAILED', 'CONSENT_GATE_DECISION', 'RETENTION_DELETED', 'LEGAL_HOLD_SUPPRESSED', 'LEGAL_HOLD_APPLIED', 'LEGAL_HOLD_LIFTED', 'INTEGRITY_VERIFIED', 'INTEGRITY_MISMATCH', 'START_DENIED', 'STOP_DENIED');

-- AlterTable
ALTER TABLE "MediaSession" ADD COLUMN     "activeRecordingId" TEXT;

-- CreateTable
CREATE TABLE "Recording" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "status" "RecordingStatus" NOT NULL DEFAULT 'PENDING',
    "startedByActorType" "AuditActorType" NOT NULL,
    "startedByAccountId" TEXT,
    "startedByGuestId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stoppedByActorType" "AuditActorType",
    "stoppedByAccountId" TEXT,
    "stoppedByGuestId" TEXT,
    "stoppedAt" TIMESTAMP(3),
    "stopReason" "RecordingStopReason",
    "segmentSequence" INTEGER NOT NULL DEFAULT 0,
    "egressHandle" TEXT,
    "durationMs" INTEGER,
    "storageBackend" TEXT,
    "storageKey" TEXT,
    "sizeBytes" INTEGER,
    "contentHash" TEXT,
    "integrityVerifiedAt" TIMESTAMP(3),
    "integrityMismatch" BOOLEAN NOT NULL DEFAULT false,
    "retentionPolicyApplied" TEXT,
    "retentionDueAt" TIMESTAMP(3),
    "legalHold" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "deletionReason" TEXT,
    "appliedTemplateConfig" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "Recording_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordingAccessGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "granteeActorType" "AuditActorType" NOT NULL,
    "granteeAccountId" TEXT,
    "granteeGuestId" TEXT,
    "granteeRole" TEXT NOT NULL,
    "capability" "RecordingAccessCapability" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "issuedByAccountId" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "RecordingAccessGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordingAccessEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "eventType" "RecordingAccessEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "actorRole" TEXT,
    "capability" "RecordingAccessCapability",
    "grantId" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "RecordingAccessEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordingLifecycleEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "eventType" "RecordingLifecycleEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "contentHash" TEXT,
    "stopReason" TEXT,
    "consentOutcome" TEXT,
    "reason" TEXT,
    "previousValue" JSONB,
    "newValue" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "RecordingLifecycleEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Recording_organizationId_meetingId_createdAt_idx" ON "Recording"("organizationId", "meetingId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Recording_organizationId_mediaSessionId_idx" ON "Recording"("organizationId", "mediaSessionId");

-- CreateIndex
CREATE INDEX "Recording_status_retentionDueAt_idx" ON "Recording"("status", "retentionDueAt");

-- CreateIndex
CREATE INDEX "Recording_mediaSessionId_status_idx" ON "Recording"("mediaSessionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RecordingAccessGrant_tokenHash_key" ON "RecordingAccessGrant"("tokenHash");

-- CreateIndex
CREATE INDEX "RecordingAccessGrant_organizationId_recordingId_issuedAt_idx" ON "RecordingAccessGrant"("organizationId", "recordingId", "issuedAt" DESC);

-- CreateIndex
CREATE INDEX "RecordingAccessGrant_expiresAt_idx" ON "RecordingAccessGrant"("expiresAt");

-- CreateIndex
CREATE INDEX "RecordingAccessEvent_organizationId_recordingId_createdAt_idx" ON "RecordingAccessEvent"("organizationId", "recordingId", "createdAt");

-- CreateIndex
CREATE INDEX "RecordingAccessEvent_organizationId_meetingId_createdAt_idx" ON "RecordingAccessEvent"("organizationId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "RecordingLifecycleEvent_organizationId_mediaSessionId_creat_idx" ON "RecordingLifecycleEvent"("organizationId", "mediaSessionId", "createdAt");

-- CreateIndex
CREATE INDEX "RecordingLifecycleEvent_organizationId_meetingId_createdAt_idx" ON "RecordingLifecycleEvent"("organizationId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "RecordingLifecycleEvent_recordingId_eventType_createdAt_idx" ON "RecordingLifecycleEvent"("recordingId", "eventType", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MediaSession_activeRecordingId_key" ON "MediaSession"("activeRecordingId");

-- AddForeignKey
ALTER TABLE "Recording" ADD CONSTRAINT "Recording_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recording" ADD CONSTRAINT "Recording_mediaSessionId_fkey" FOREIGN KEY ("mediaSessionId") REFERENCES "MediaSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordingAccessGrant" ADD CONSTRAINT "RecordingAccessGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordingAccessGrant" ADD CONSTRAINT "RecordingAccessGrant_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "Recording"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordingAccessEvent" ADD CONSTRAINT "RecordingAccessEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordingAccessEvent" ADD CONSTRAINT "RecordingAccessEvent_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "Recording"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordingLifecycleEvent" ADD CONSTRAINT "RecordingLifecycleEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordingLifecycleEvent" ADD CONSTRAINT "RecordingLifecycleEvent_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "Recording"("id") ON DELETE CASCADE ON UPDATE CASCADE;

