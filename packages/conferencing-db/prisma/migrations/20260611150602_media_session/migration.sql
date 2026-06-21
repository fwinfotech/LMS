-- CreateEnum
CREATE TYPE "MediaRoomMode" AS ENUM ('CONSULTATION', 'CLASS', 'PRIVATE', 'OBSERVATION', 'LOW_BANDWIDTH');

-- CreateEnum
CREATE TYPE "MediaConnectionState" AS ENUM ('CONNECTING', 'CONNECTED', 'RECONNECTING', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "MediaParticipantRole" AS ENUM ('HOST', 'PARTICIPANT', 'OBSERVER');

-- CreateTable
CREATE TABLE "MediaSession" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "roomName" TEXT NOT NULL,
    "mode" "MediaRoomMode" NOT NULL DEFAULT 'CONSULTATION',
    "modeChangedByAccountId" TEXT,
    "modeChangedAt" TIMESTAMP(3),
    "recordingActive" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParticipantMediaState" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "resolvedIdentityKey" TEXT NOT NULL,
    "accountId" TEXT,
    "guestIdentityId" TEXT,
    "lobbyArrivalId" TEXT,
    "displayName" TEXT NOT NULL,
    "participantRole" "MediaParticipantRole" NOT NULL,
    "connectionState" "MediaConnectionState" NOT NULL DEFAULT 'CONNECTING',
    "micMuted" BOOLEAN NOT NULL DEFAULT true,
    "cameraOn" BOOLEAN NOT NULL DEFAULT false,
    "hasMicCapability" BOOLEAN NOT NULL DEFAULT true,
    "qualityLevel" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "audioFirst" BOOLEAN NOT NULL DEFAULT false,
    "credentialIssuedAt" TIMESTAMP(3),
    "credentialExpiresAt" TIMESTAMP(3),
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "droppedAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ParticipantMediaState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MediaSession_roomName_key" ON "MediaSession"("roomName");

-- CreateIndex
CREATE INDEX "MediaSession_organizationId_meetingId_idx" ON "MediaSession"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "MediaSession_organizationId_endedAt_idx" ON "MediaSession"("organizationId", "endedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MediaSession_meetingId_occurrenceId_key" ON "MediaSession"("meetingId", "occurrenceId");

-- CreateIndex
CREATE INDEX "ParticipantMediaState_organizationId_mediaSessionId_connect_idx" ON "ParticipantMediaState"("organizationId", "mediaSessionId", "connectionState");

-- CreateIndex
CREATE INDEX "ParticipantMediaState_connectionState_lastSeenAt_idx" ON "ParticipantMediaState"("connectionState", "lastSeenAt");

-- CreateIndex
CREATE INDEX "ParticipantMediaState_guestIdentityId_idx" ON "ParticipantMediaState"("guestIdentityId");

-- CreateIndex
CREATE UNIQUE INDEX "ParticipantMediaState_mediaSessionId_resolvedIdentityKey_key" ON "ParticipantMediaState"("mediaSessionId", "resolvedIdentityKey");

-- AddForeignKey
ALTER TABLE "MediaSession" ADD CONSTRAINT "MediaSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParticipantMediaState" ADD CONSTRAINT "ParticipantMediaState_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParticipantMediaState" ADD CONSTRAINT "ParticipantMediaState_mediaSessionId_fkey" FOREIGN KEY ("mediaSessionId") REFERENCES "MediaSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParticipantMediaState" ADD CONSTRAINT "ParticipantMediaState_guestIdentityId_fkey" FOREIGN KEY ("guestIdentityId") REFERENCES "GuestIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

