-- CreateEnum
CREATE TYPE "LobbyArrivalState" AS ENUM ('WAITING', 'ADMITTED', 'DENIED', 'LEFT');

-- CreateEnum
CREATE TYPE "LobbyAdmissionKind" AS ENUM ('MANUAL_HOST', 'MANUAL_ASSISTANT', 'AUTO_RULE', 'READMISSION');

-- CreateEnum
CREATE TYPE "LobbyDecisionActorType" AS ENUM ('HOST', 'ASSISTANT', 'OWNER_ADMIN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "InviteStatus" AS ENUM ('INVITED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AutoAdmitOutcome" AS ENUM ('ADMIT', 'HOLD');

-- CreateTable
CREATE TABLE "LobbyRoom" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "admissionPolicy" TEXT NOT NULL DEFAULT 'WAITING_ROOM',
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "lockedAt" TIMESTAMP(3),
    "lockedByAccountId" TEXT,
    "hostPresentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LobbyRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LobbyArrival" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "lobbyRoomId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "resolvedIdentityKey" TEXT NOT NULL,
    "accountId" TEXT,
    "guestIdentityId" TEXT,
    "claimedDisplayName" TEXT NOT NULL,
    "reasonForVisit" TEXT,
    "inviteStatus" "InviteStatus" NOT NULL DEFAULT 'UNKNOWN',
    "state" "LobbyArrivalState" NOT NULL DEFAULT 'WAITING',
    "decisionKind" "LobbyAdmissionKind",
    "decidedByAccountId" TEXT,
    "decidedByActorType" "LobbyDecisionActorType",
    "matchedRuleId" TEXT,
    "decisionReason" TEXT,
    "readmission" BOOLEAN NOT NULL DEFAULT false,
    "arrivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "admittedAt" TIMESTAMP(3),
    "droppedAt" TIMESTAMP(3),
    "deniedAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LobbyArrival_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LobbyArrivalFlag" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "arrivalId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "createdByAccountId" TEXT NOT NULL,
    "createdByActorType" "LobbyDecisionActorType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LobbyArrivalFlag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutoAdmitRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT,
    "lobbyRoomId" TEXT,
    "matchRole" "OrgRole",
    "matchInviteStatus" "InviteStatus",
    "outcome" "AutoAdmitOutcome" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutoAdmitRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreScreeningGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "lobbyRoomId" TEXT,
    "assistantAccountId" TEXT NOT NULL,
    "grantedByAccountId" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PreScreeningGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LobbyRoom_meetingId_key" ON "LobbyRoom"("meetingId");

-- CreateIndex
CREATE INDEX "LobbyRoom_organizationId_idx" ON "LobbyRoom"("organizationId");

-- CreateIndex
CREATE INDEX "LobbyArrival_organizationId_meetingId_state_idx" ON "LobbyArrival"("organizationId", "meetingId", "state");

-- CreateIndex
CREATE INDEX "LobbyArrival_lobbyRoomId_arrivedAt_idx" ON "LobbyArrival"("lobbyRoomId", "arrivedAt");

-- CreateIndex
CREATE INDEX "LobbyArrival_state_lastSeenAt_idx" ON "LobbyArrival"("state", "lastSeenAt");

-- CreateIndex
CREATE INDEX "LobbyArrival_guestIdentityId_idx" ON "LobbyArrival"("guestIdentityId");

-- CreateIndex
CREATE INDEX "LobbyArrivalFlag_organizationId_arrivalId_idx" ON "LobbyArrivalFlag"("organizationId", "arrivalId");

-- CreateIndex
CREATE INDEX "AutoAdmitRule_organizationId_meetingId_enabled_idx" ON "AutoAdmitRule"("organizationId", "meetingId", "enabled");

-- CreateIndex
CREATE INDEX "PreScreeningGrant_organizationId_meetingId_idx" ON "PreScreeningGrant"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "PreScreeningGrant_organizationId_assistantAccountId_idx" ON "PreScreeningGrant"("organizationId", "assistantAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "PreScreeningGrant_meetingId_assistantAccountId_key" ON "PreScreeningGrant"("meetingId", "assistantAccountId");

-- AddForeignKey
ALTER TABLE "LobbyRoom" ADD CONSTRAINT "LobbyRoom_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LobbyRoom" ADD CONSTRAINT "LobbyRoom_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LobbyArrival" ADD CONSTRAINT "LobbyArrival_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LobbyArrival" ADD CONSTRAINT "LobbyArrival_lobbyRoomId_fkey" FOREIGN KEY ("lobbyRoomId") REFERENCES "LobbyRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LobbyArrival" ADD CONSTRAINT "LobbyArrival_guestIdentityId_fkey" FOREIGN KEY ("guestIdentityId") REFERENCES "GuestIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LobbyArrivalFlag" ADD CONSTRAINT "LobbyArrivalFlag_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LobbyArrivalFlag" ADD CONSTRAINT "LobbyArrivalFlag_arrivalId_fkey" FOREIGN KEY ("arrivalId") REFERENCES "LobbyArrival"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutoAdmitRule" ADD CONSTRAINT "AutoAdmitRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutoAdmitRule" ADD CONSTRAINT "AutoAdmitRule_lobbyRoomId_fkey" FOREIGN KEY ("lobbyRoomId") REFERENCES "LobbyRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreScreeningGrant" ADD CONSTRAINT "PreScreeningGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreScreeningGrant" ADD CONSTRAINT "PreScreeningGrant_lobbyRoomId_fkey" FOREIGN KEY ("lobbyRoomId") REFERENCES "LobbyRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Partial unique index (non-declarative — Prisma cannot express WHERE on @@unique).
-- Mirrored append-only in prisma/migrations-extra/lobby_constraints.sql (Article XVI).
-- One LIVE queue entry per person per meeting (FR-004). Terminal rows (DENIED/LEFT)
-- are historical and excluded, so a deny-then-return creates a fresh row (R7/R13).
CREATE UNIQUE INDEX "lobby_arrival_one_live_per_identity"
  ON "LobbyArrival" ("meetingId", "resolvedIdentityKey")
  WHERE "state" IN ('WAITING', 'ADMITTED');
