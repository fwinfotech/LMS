-- CreateEnum
CREATE TYPE "TemplateVertical" AS ENUM ('LEGAL', 'THERAPY', 'EDUCATION', 'FITNESS');
-- CreateEnum
CREATE TYPE "TemplateStatus" AS ENUM ('ACTIVE', 'ARCHIVED');
-- CreateEnum
CREATE TYPE "RequiredStepType" AS ENUM ('INTAKE', 'CONSENT', 'IDENTITY_CHECK', 'ATTENDANCE', 'CERTIFICATE');
-- CreateEnum
CREATE TYPE "RequiredStepStatus" AS ENUM ('PENDING', 'SATISFIED', 'BLOCKED');
-- CreateTable
CREATE TABLE "MeetingTemplate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "vertical" "TemplateVertical" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "TemplateStatus" NOT NULL DEFAULT 'ACTIVE',
    "config" JSONB NOT NULL,
    "createdByAccountId" TEXT NOT NULL,
    "clonedFromId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MeetingTemplate_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "MeetingRequiredStep" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "stepType" "RequiredStepType" NOT NULL,
    "status" "RequiredStepStatus" NOT NULL DEFAULT 'PENDING',
    "satisfiedByActorType" "AuditActorType",
    "satisfiedByAccountId" TEXT,
    "satisfiedByGuestId" TEXT,
    "satisfiedAt" TIMESTAMP(3),
    "satisfactionSource" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,
    CONSTRAINT "MeetingRequiredStep_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE INDEX "MeetingTemplate_organizationId_status_idx" ON "MeetingTemplate"("organizationId", "status");
-- CreateIndex
CREATE INDEX "MeetingTemplate_organizationId_vertical_status_idx" ON "MeetingTemplate"("organizationId", "vertical", "status");
-- CreateIndex
CREATE UNIQUE INDEX "MeetingTemplate_organizationId_vertical_name_key" ON "MeetingTemplate"("organizationId", "vertical", "name");
-- CreateIndex
CREATE INDEX "MeetingRequiredStep_organizationId_meetingId_idx" ON "MeetingRequiredStep"("organizationId", "meetingId");
-- CreateIndex
CREATE INDEX "MeetingRequiredStep_meetingId_status_idx" ON "MeetingRequiredStep"("meetingId", "status");
-- CreateIndex
CREATE UNIQUE INDEX "MeetingRequiredStep_meetingId_stepType_key" ON "MeetingRequiredStep"("meetingId", "stepType");
-- AddForeignKey
ALTER TABLE "MeetingTemplate" ADD CONSTRAINT "MeetingTemplate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "MeetingTemplate" ADD CONSTRAINT "MeetingTemplate_clonedFromId_fkey" FOREIGN KEY ("clonedFromId") REFERENCES "MeetingTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "MeetingRequiredStep" ADD CONSTRAINT "MeetingRequiredStep_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "MeetingRequiredStep" ADD CONSTRAINT "MeetingRequiredStep_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;
