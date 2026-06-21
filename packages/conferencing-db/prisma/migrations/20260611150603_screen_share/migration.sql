-- CreateEnum
CREATE TYPE "ScreenSharePermissionMode" AS ENUM ('HOST_ONLY', 'EXPLICIT_GRANT', 'ALL_PARTICIPANTS');

-- CreateEnum
CREATE TYPE "ScreenShareContentType" AS ENUM ('SCREEN', 'WINDOW', 'TAB');

-- CreateEnum
CREATE TYPE "ScreenShareEventType" AS ENUM ('STARTED', 'STOPPED', 'TAKEN_OVER', 'REQUESTED', 'REQUEST_GRANTED', 'REQUEST_DENIED', 'REQUEST_CANCELLED', 'PERMISSION_GRANTED', 'PERMISSION_REVOKED', 'POLICY_CHANGED', 'SPOTLIGHT_CHANGED', 'START_DENIED', 'SPOTLIGHT_DENIED', 'PERMISSION_DENIED');

-- CreateTable
CREATE TABLE "ScreenShareState" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "permissionMode" "ScreenSharePermissionMode" NOT NULL DEFAULT 'HOST_ONLY',
    "maxConcurrentShares" INTEGER NOT NULL DEFAULT 1,
    "spotlightParticipantId" TEXT,
    "spotlightSetByAccountId" TEXT,
    "spotlightChangedAt" TIMESTAMP(3),
    "autoSpotlightOnShare" BOOLEAN NOT NULL DEFAULT false,
    "activeShareEventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScreenShareState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScreenShareGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "screenShareStateId" TEXT NOT NULL,
    "resolvedIdentityKey" TEXT NOT NULL,
    "participantId" TEXT,
    "grantedByAccountId" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedByAccountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScreenShareGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScreenShareEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "screenShareStateId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "eventType" "ScreenShareEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "targetParticipantId" TEXT,
    "targetResolvedIdentityKey" TEXT,
    "contentType" "ScreenShareContentType",
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,
    "requestState" TEXT,
    "decidedByAccountId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "previousValue" JSONB,
    "newValue" JSONB,
    "activeShareEventId" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScreenShareEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ScreenShareState_mediaSessionId_key" ON "ScreenShareState"("mediaSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "ScreenShareState_activeShareEventId_key" ON "ScreenShareState"("activeShareEventId");

-- CreateIndex
CREATE INDEX "ScreenShareState_organizationId_mediaSessionId_idx" ON "ScreenShareState"("organizationId", "mediaSessionId");

-- CreateIndex
CREATE INDEX "ScreenShareGrant_organizationId_screenShareStateId_revokedA_idx" ON "ScreenShareGrant"("organizationId", "screenShareStateId", "revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ScreenShareGrant_screenShareStateId_resolvedIdentityKey_key" ON "ScreenShareGrant"("screenShareStateId", "resolvedIdentityKey");

-- CreateIndex
CREATE INDEX "ScreenShareEvent_organizationId_mediaSessionId_createdAt_idx" ON "ScreenShareEvent"("organizationId", "mediaSessionId", "createdAt");

-- CreateIndex
CREATE INDEX "ScreenShareEvent_organizationId_meetingId_createdAt_idx" ON "ScreenShareEvent"("organizationId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "ScreenShareEvent_screenShareStateId_eventType_endedAt_idx" ON "ScreenShareEvent"("screenShareStateId", "eventType", "endedAt");

-- CreateIndex
CREATE INDEX "ScreenShareEvent_screenShareStateId_requestState_idx" ON "ScreenShareEvent"("screenShareStateId", "requestState");

-- AddForeignKey
ALTER TABLE "ScreenShareState" ADD CONSTRAINT "ScreenShareState_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenShareState" ADD CONSTRAINT "ScreenShareState_mediaSessionId_fkey" FOREIGN KEY ("mediaSessionId") REFERENCES "MediaSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenShareGrant" ADD CONSTRAINT "ScreenShareGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenShareGrant" ADD CONSTRAINT "ScreenShareGrant_screenShareStateId_fkey" FOREIGN KEY ("screenShareStateId") REFERENCES "ScreenShareState"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenShareEvent" ADD CONSTRAINT "ScreenShareEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenShareEvent" ADD CONSTRAINT "ScreenShareEvent_screenShareStateId_fkey" FOREIGN KEY ("screenShareStateId") REFERENCES "ScreenShareState"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenShareEvent" ADD CONSTRAINT "ScreenShareEvent_activeShareEventId_fkey" FOREIGN KEY ("activeShareEventId") REFERENCES "ScreenShareEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
