-- CreateEnum
CREATE TYPE "BreakoutSessionStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "BreakoutRoomStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "BreakoutMemberRole" AS ENUM ('MEMBER', 'OBSERVER');

-- CreateEnum
CREATE TYPE "BreakoutEventType" AS ENUM ('OPENED', 'CLOSED', 'ROOM_CREATED', 'ASSIGNED', 'MOVED', 'RETURNED_ALL', 'AUTO_ASSIGNED', 'TIMER_SET', 'TIMER_EXTENDED', 'TIMER_EXPIRED', 'OBSERVER_JOINED', 'OBSERVER_LEFT', 'ACTION_DENIED');

-- CreateTable
CREATE TABLE "BreakoutSession" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "status" "BreakoutSessionStatus" NOT NULL DEFAULT 'OPEN',
    "openedByAccountId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedReason" TEXT,
    "timerEndsAt" TIMESTAMP(3),
    "closingWarningAt" TIMESTAMP(3),
    "warningEmittedAt" TIMESTAMP(3),
    "timerSetByAccountId" TEXT,
    "timerSetAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BreakoutSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BreakoutRoom" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "breakoutSessionId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "status" "BreakoutRoomStatus" NOT NULL DEFAULT 'OPEN',
    "createdByAccountId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BreakoutRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BreakoutMembership" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "breakoutSessionId" TEXT NOT NULL,
    "roomId" TEXT,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "resolvedIdentityKey" TEXT NOT NULL,
    "participantId" TEXT,
    "accountId" TEXT,
    "guestIdentityId" TEXT,
    "displayName" TEXT NOT NULL,
    "role" "BreakoutMemberRole" NOT NULL DEFAULT 'MEMBER',
    "assignedByAccountId" TEXT NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),
    "credentialIssuedAt" TIMESTAMP(3),
    "credentialExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BreakoutMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BreakoutEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "breakoutSessionId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "eventType" "BreakoutEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "targetParticipantId" TEXT,
    "targetResolvedIdentityKey" TEXT,
    "sourceRoomId" TEXT,
    "targetRoomId" TEXT,
    "previousValue" JSONB,
    "newValue" JSONB,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BreakoutEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BreakoutSession_mediaSessionId_key" ON "BreakoutSession"("mediaSessionId");

-- CreateIndex
CREATE INDEX "BreakoutSession_organizationId_meetingId_idx" ON "BreakoutSession"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "BreakoutSession_status_timerEndsAt_idx" ON "BreakoutSession"("status", "timerEndsAt");

-- CreateIndex
CREATE INDEX "BreakoutSession_status_closingWarningAt_idx" ON "BreakoutSession"("status", "closingWarningAt");

-- CreateIndex
CREATE UNIQUE INDEX "BreakoutRoom_roomName_key" ON "BreakoutRoom"("roomName");

-- CreateIndex
CREATE INDEX "BreakoutRoom_organizationId_breakoutSessionId_status_idx" ON "BreakoutRoom"("organizationId", "breakoutSessionId", "status");

-- CreateIndex
CREATE INDEX "BreakoutRoom_breakoutSessionId_sequence_idx" ON "BreakoutRoom"("breakoutSessionId", "sequence");

-- CreateIndex
CREATE INDEX "BreakoutMembership_organizationId_breakoutSessionId_roomId_idx" ON "BreakoutMembership"("organizationId", "breakoutSessionId", "roomId");

-- CreateIndex
CREATE INDEX "BreakoutMembership_roomId_role_idx" ON "BreakoutMembership"("roomId", "role");

-- CreateIndex
CREATE INDEX "BreakoutMembership_guestIdentityId_idx" ON "BreakoutMembership"("guestIdentityId");

-- CreateIndex
CREATE UNIQUE INDEX "BreakoutMembership_breakoutSessionId_resolvedIdentityKey_key" ON "BreakoutMembership"("breakoutSessionId", "resolvedIdentityKey");

-- CreateIndex
CREATE INDEX "BreakoutEvent_organizationId_mediaSessionId_createdAt_idx" ON "BreakoutEvent"("organizationId", "mediaSessionId", "createdAt");

-- CreateIndex
CREATE INDEX "BreakoutEvent_organizationId_meetingId_createdAt_idx" ON "BreakoutEvent"("organizationId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "BreakoutEvent_breakoutSessionId_eventType_createdAt_idx" ON "BreakoutEvent"("breakoutSessionId", "eventType", "createdAt");

-- AddForeignKey
ALTER TABLE "BreakoutSession" ADD CONSTRAINT "BreakoutSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BreakoutSession" ADD CONSTRAINT "BreakoutSession_mediaSessionId_fkey" FOREIGN KEY ("mediaSessionId") REFERENCES "MediaSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BreakoutRoom" ADD CONSTRAINT "BreakoutRoom_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BreakoutRoom" ADD CONSTRAINT "BreakoutRoom_breakoutSessionId_fkey" FOREIGN KEY ("breakoutSessionId") REFERENCES "BreakoutSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BreakoutMembership" ADD CONSTRAINT "BreakoutMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BreakoutMembership" ADD CONSTRAINT "BreakoutMembership_breakoutSessionId_fkey" FOREIGN KEY ("breakoutSessionId") REFERENCES "BreakoutSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BreakoutMembership" ADD CONSTRAINT "BreakoutMembership_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "BreakoutRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BreakoutMembership" ADD CONSTRAINT "BreakoutMembership_guestIdentityId_fkey" FOREIGN KEY ("guestIdentityId") REFERENCES "GuestIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BreakoutEvent" ADD CONSTRAINT "BreakoutEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BreakoutEvent" ADD CONSTRAINT "BreakoutEvent_breakoutSessionId_fkey" FOREIGN KEY ("breakoutSessionId") REFERENCES "BreakoutSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
