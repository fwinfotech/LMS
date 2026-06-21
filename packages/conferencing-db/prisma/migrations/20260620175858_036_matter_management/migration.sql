-- CreateEnum
CREATE TYPE "MatterStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "MatterLinkTargetType" AS ENUM ('MEETING', 'RECORDING', 'FILE', 'MEDIA_SESSION', 'SEALED_SESSION');

-- CreateEnum
CREATE TYPE "ExhibitSourceType" AS ENUM ('RECORDING', 'FILE');

-- CreateTable
CREATE TABLE "matter" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "caseNumber" TEXT NOT NULL,
    "referenceNumber" TEXT NOT NULL,
    "referenceYear" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "status" "MatterStatus" NOT NULL DEFAULT 'OPEN',
    "exhibitCounter" INTEGER NOT NULL DEFAULT 0,
    "openedByAccountId" TEXT NOT NULL,
    "closedByAccountId" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "matter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matter_sequence" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "matter_sequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matter_link" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "matterId" TEXT NOT NULL,
    "linkType" "MatterLinkTargetType" NOT NULL,
    "targetId" TEXT NOT NULL,
    "linkedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "matter_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matter_exhibit" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "matterId" TEXT NOT NULL,
    "exhibitNumber" INTEGER NOT NULL,
    "exhibitMark" TEXT NOT NULL,
    "sourceType" "ExhibitSourceType" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceContentHash" TEXT,
    "title" TEXT NOT NULL,
    "introducedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "matter_exhibit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recording_certification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "matterId" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "statementRef" TEXT,
    "certifiedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "recording_certification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "matter_organizationId_status_createdAt_idx" ON "matter"("organizationId", "status", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "matter_organizationId_caseNumber_key" ON "matter"("organizationId", "caseNumber");

-- CreateIndex
CREATE UNIQUE INDEX "matter_organizationId_referenceNumber_key" ON "matter"("organizationId", "referenceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "matter_sequence_organizationId_year_key" ON "matter_sequence"("organizationId", "year");

-- CreateIndex
CREATE INDEX "matter_link_organizationId_matterId_createdAt_idx" ON "matter_link"("organizationId", "matterId", "createdAt");

-- CreateIndex
CREATE INDEX "matter_link_organizationId_linkType_targetId_idx" ON "matter_link"("organizationId", "linkType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "matter_link_matterId_linkType_targetId_key" ON "matter_link"("matterId", "linkType", "targetId");

-- CreateIndex
CREATE INDEX "matter_exhibit_organizationId_matterId_exhibitNumber_idx" ON "matter_exhibit"("organizationId", "matterId", "exhibitNumber");

-- CreateIndex
CREATE UNIQUE INDEX "matter_exhibit_matterId_exhibitNumber_key" ON "matter_exhibit"("matterId", "exhibitNumber");

-- CreateIndex
CREATE UNIQUE INDEX "recording_certification_recordingId_key" ON "recording_certification"("recordingId");

-- CreateIndex
CREATE INDEX "recording_certification_organizationId_matterId_createdAt_idx" ON "recording_certification"("organizationId", "matterId", "createdAt");

-- AddForeignKey
ALTER TABLE "matter" ADD CONSTRAINT "matter_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matter_sequence" ADD CONSTRAINT "matter_sequence_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matter_link" ADD CONSTRAINT "matter_link_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matter_link" ADD CONSTRAINT "matter_link_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "matter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matter_exhibit" ADD CONSTRAINT "matter_exhibit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matter_exhibit" ADD CONSTRAINT "matter_exhibit_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "matter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recording_certification" ADD CONSTRAINT "recording_certification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recording_certification" ADD CONSTRAINT "recording_certification_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "matter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 036 — tele-law matter / case management. The matter_exhibit ledger
-- (the gap-free per-matter exhibit-introduction evidence + the snapshotted source
-- integrity hash) and the recording_certification ledger (the §65B "true & accurate
-- electronic record" certification pinned to the recording's contentHash) are BOTH
-- APPEND-ONLY (FR-003/FR-006): they refuse ANY UPDATE/DELETE (reuse audit_append_only's
-- RAISE — the % refused message names the op; the credit_note / privilege_interval_event /
-- sso_login_event precedent). An exhibit is introduced ONCE (the next gap-free number under
-- FOR UPDATE on matter.exhibitCounter, the @@unique([matterId, exhibitNumber]) race guard);
-- a recording is certified ONCE (the @@unique([recordingId]) primitive — re-certify → 409).
-- NOTE: matter / matter_sequence / matter_link are MUTABLE (status lifecycle / counter bump /
-- add-remove link) and are deliberately NOT triggered. PII-free by construction (the typed
-- matter-events.ts builders carry only ids / references / a sha256 contentHash / a gap-free
-- exhibit number — NEVER a case party's name or privileged content). These statements are
-- pasted from migrations-extra/append_only.sql (Article XVI). APPEND-ONLY: never edit a
-- shipped statement.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.matter_exhibit') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS matter_exhibit_no_update ON matter_exhibit';
    EXECUTE 'CREATE TRIGGER matter_exhibit_no_update BEFORE UPDATE ON matter_exhibit
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS matter_exhibit_no_delete ON matter_exhibit';
    EXECUTE 'CREATE TRIGGER matter_exhibit_no_delete BEFORE DELETE ON matter_exhibit
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.recording_certification') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS recording_certification_no_update ON recording_certification';
    EXECUTE 'CREATE TRIGGER recording_certification_no_update BEFORE UPDATE ON recording_certification
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS recording_certification_no_delete ON recording_certification';
    EXECUTE 'CREATE TRIGGER recording_certification_no_delete BEFORE DELETE ON recording_certification
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
