-- CreateEnum
CREATE TYPE "MeetingType" AS ENUM ('INSTANT', 'SCHEDULED', 'RECURRING');

-- CreateEnum
CREATE TYPE "MeetingStatus" AS ENUM ('SCHEDULED', 'STARTED', 'ENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OccurrenceStatus" AS ENUM ('SCHEDULED', 'STARTED', 'ENDED', 'CANCELLED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "JoinLinkRole" AS ENUM ('HOST', 'PARTICIPANT');

-- CreateEnum
CREATE TYPE "RecurrenceFreq" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "ReminderState" AS ENUM ('PENDING', 'FIRED', 'CANCELLED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "ReminderChannel" AS ENUM ('EMAIL');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "defaultTimezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata';

-- CreateTable
CREATE TABLE "Meeting" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "type" "MeetingType" NOT NULL,
    "status" "MeetingStatus" NOT NULL DEFAULT 'SCHEDULED',
    "title" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "hostAccountId" TEXT NOT NULL,
    "createdByAccountId" TEXT NOT NULL,
    "admissionPolicy" TEXT NOT NULL DEFAULT 'WAITING_ROOM',
    "recordingDefault" BOOLEAN NOT NULL DEFAULT false,
    "layoutMode" TEXT NOT NULL DEFAULT 'DEFAULT',
    "templateId" TEXT,
    "appliedTemplateConfig" JSONB,
    "requiredSteps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cancelledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Meeting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecurrenceRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "rrule" TEXT NOT NULL,
    "freq" "RecurrenceFreq" NOT NULL,
    "interval" INTEGER NOT NULL DEFAULT 1,
    "byWeekday" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "count" INTEGER,
    "until" TIMESTAMP(3),
    "materializedTo" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecurrenceRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeetingOccurrence" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "timezone" TEXT NOT NULL,
    "status" "OccurrenceStatus" NOT NULL DEFAULT 'SCHEDULED',
    "sequence" INTEGER NOT NULL,
    "isOverride" BOOLEAN NOT NULL DEFAULT false,
    "originalStartsAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingOccurrence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JoinLink" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "role" "JoinLinkRole" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JoinLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReminderScheduleEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "offsetMinutes" INTEGER NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "channel" "ReminderChannel" NOT NULL DEFAULT 'EMAIL',
    "recipientScope" TEXT NOT NULL DEFAULT 'ALL',
    "state" "ReminderState" NOT NULL DEFAULT 'PENDING',
    "firedAt" TIMESTAMP(3),
    "stale" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReminderScheduleEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeetingDelegation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "hostAccountId" TEXT NOT NULL,
    "assistantAccountId" TEXT NOT NULL,
    "grantedByAccountId" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MeetingDelegation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Meeting_organizationId_status_idx" ON "Meeting"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Meeting_organizationId_hostAccountId_status_idx" ON "Meeting"("organizationId", "hostAccountId", "status");

-- CreateIndex
CREATE INDEX "Meeting_organizationId_createdAt_idx" ON "Meeting"("organizationId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "RecurrenceRule_meetingId_key" ON "RecurrenceRule"("meetingId");

-- CreateIndex
CREATE INDEX "RecurrenceRule_organizationId_idx" ON "RecurrenceRule"("organizationId");

-- CreateIndex
CREATE INDEX "RecurrenceRule_materializedTo_idx" ON "RecurrenceRule"("materializedTo");

-- CreateIndex
CREATE INDEX "MeetingOccurrence_organizationId_startsAt_idx" ON "MeetingOccurrence"("organizationId", "startsAt");

-- CreateIndex
CREATE INDEX "MeetingOccurrence_meetingId_sequence_idx" ON "MeetingOccurrence"("meetingId", "sequence");

-- CreateIndex
CREATE INDEX "MeetingOccurrence_status_startsAt_idx" ON "MeetingOccurrence"("status", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingOccurrence_meetingId_originalStartsAt_key" ON "MeetingOccurrence"("meetingId", "originalStartsAt");

-- CreateIndex
CREATE UNIQUE INDEX "JoinLink_tokenHash_key" ON "JoinLink"("tokenHash");

-- CreateIndex
CREATE INDEX "JoinLink_organizationId_meetingId_idx" ON "JoinLink"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "JoinLink_occurrenceId_idx" ON "JoinLink"("occurrenceId");

-- CreateIndex
CREATE INDEX "ReminderScheduleEntry_state_dueAt_idx" ON "ReminderScheduleEntry"("state", "dueAt");

-- CreateIndex
CREATE INDEX "ReminderScheduleEntry_organizationId_meetingId_idx" ON "ReminderScheduleEntry"("organizationId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "ReminderScheduleEntry_occurrenceId_offsetMinutes_channel_key" ON "ReminderScheduleEntry"("occurrenceId", "offsetMinutes", "channel");

-- CreateIndex
CREATE INDEX "MeetingDelegation_organizationId_assistantAccountId_idx" ON "MeetingDelegation"("organizationId", "assistantAccountId");

-- CreateIndex
CREATE INDEX "MeetingDelegation_organizationId_hostAccountId_idx" ON "MeetingDelegation"("organizationId", "hostAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingDelegation_organizationId_hostAccountId_assistantAcc_key" ON "MeetingDelegation"("organizationId", "hostAccountId", "assistantAccountId");

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurrenceRule" ADD CONSTRAINT "RecurrenceRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurrenceRule" ADD CONSTRAINT "RecurrenceRule_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingOccurrence" ADD CONSTRAINT "MeetingOccurrence_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingOccurrence" ADD CONSTRAINT "MeetingOccurrence_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JoinLink" ADD CONSTRAINT "JoinLink_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JoinLink" ADD CONSTRAINT "JoinLink_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JoinLink" ADD CONSTRAINT "JoinLink_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "MeetingOccurrence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderScheduleEntry" ADD CONSTRAINT "ReminderScheduleEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderScheduleEntry" ADD CONSTRAINT "ReminderScheduleEntry_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "MeetingOccurrence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingDelegation" ADD CONSTRAINT "MeetingDelegation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
