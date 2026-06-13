-- Feature 014 — admin console (org settings, retention, legal hold).
-- Additive ONLY: three new tables + four new enums + their indexes/FKs. No existing
-- model/column is altered (the `legalHold` columns 014 flips already exist on
-- ChatMessage/Recording/File; the five retention ports keep their frozen interfaces).

-- CreateEnum
CREATE TYPE "RetentionDataClass" AS ENUM ('CHAT', 'RECORDING', 'FILE', 'ATTENDANCE', 'AUDIT_LOG');

-- CreateEnum
CREATE TYPE "RetentionMode" AS ENUM ('DAYS', 'RETAIN');

-- CreateEnum
CREATE TYPE "LegalHoldScopeType" AS ENUM ('SESSION', 'FILE');

-- CreateEnum
CREATE TYPE "LegalHoldStatus" AS ENUM ('ACTIVE', 'LIFTED');

-- CreateTable
CREATE TABLE "OrgMeetingDefaults" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "admissionPolicy" TEXT NOT NULL DEFAULT 'WAITING_ROOM',
    "recordingDefault" BOOLEAN NOT NULL DEFAULT false,
    "layoutMode" TEXT NOT NULL DEFAULT 'DEFAULT',
    "chatEnabled" BOOLEAN NOT NULL DEFAULT true,
    "screenSharePolicy" TEXT NOT NULL DEFAULT 'HOST_ONLY',
    "reminderOffsetsMinutes" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "updatedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgMeetingDefaults_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RetentionPolicy" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "dataClass" "RetentionDataClass" NOT NULL,
    "mode" "RetentionMode" NOT NULL DEFAULT 'DAYS',
    "retentionDays" INTEGER,
    "updatedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RetentionPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalHold" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "dataClass" "RetentionDataClass" NOT NULL,
    "scopeType" "LegalHoldScopeType" NOT NULL,
    "scopeId" TEXT NOT NULL,
    "status" "LegalHoldStatus" NOT NULL DEFAULT 'ACTIVE',
    "reason" TEXT,
    "placedByAccountId" TEXT NOT NULL,
    "placedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "liftedByAccountId" TEXT,
    "liftedAt" TIMESTAMP(3),
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegalHold_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrgMeetingDefaults_organizationId_key" ON "OrgMeetingDefaults"("organizationId");

-- CreateIndex
CREATE INDEX "OrgMeetingDefaults_organizationId_idx" ON "OrgMeetingDefaults"("organizationId");

-- CreateIndex
CREATE INDEX "RetentionPolicy_organizationId_idx" ON "RetentionPolicy"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "RetentionPolicy_organizationId_dataClass_key" ON "RetentionPolicy"("organizationId", "dataClass");

-- CreateIndex
CREATE INDEX "LegalHold_organizationId_dataClass_status_idx" ON "LegalHold"("organizationId", "dataClass", "status");

-- CreateIndex
CREATE INDEX "LegalHold_organizationId_scopeType_scopeId_idx" ON "LegalHold"("organizationId", "scopeType", "scopeId");

-- CreateIndex
CREATE UNIQUE INDEX "LegalHold_organizationId_dataClass_scopeType_scopeId_status_key" ON "LegalHold"("organizationId", "dataClass", "scopeType", "scopeId", "status");

-- AddForeignKey
ALTER TABLE "OrgMeetingDefaults" ADD CONSTRAINT "OrgMeetingDefaults_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetentionPolicy" ADD CONSTRAINT "RetentionPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalHold" ADD CONSTRAINT "LegalHold_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
