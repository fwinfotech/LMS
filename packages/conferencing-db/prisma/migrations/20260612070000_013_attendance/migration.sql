-- CreateEnum
CREATE TYPE "AttendanceVerdict" AS ENUM ('PRESENT', 'PARTIAL', 'ABSENT');

-- CreateEnum
CREATE TYPE "CertificateStatus" AS ENUM ('ISSUED', 'REVOKED');

-- CreateTable
CREATE TABLE "AttendanceSegment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "resolvedIdentityKey" TEXT NOT NULL,
    "accountId" TEXT,
    "guestIdentityId" TEXT,
    "participantId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MAIN',
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "closeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRecord" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "resolvedIdentityKey" TEXT NOT NULL,
    "accountId" TEXT,
    "guestIdentityId" TEXT,
    "displayName" TEXT NOT NULL,
    "creditedDurationSec" INTEGER NOT NULL DEFAULT 0,
    "firstJoinAt" TIMESTAMP(3),
    "lastLeaveAt" TIMESTAMP(3),
    "segmentCount" INTEGER NOT NULL DEFAULT 0,
    "breakoutDurationSec" INTEGER NOT NULL DEFAULT 0,
    "effectiveLengthSec" INTEGER NOT NULL DEFAULT 0,
    "effectiveLengthBasis" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "lateJoin" BOOLEAN NOT NULL DEFAULT false,
    "earlyLeave" BOOLEAN NOT NULL DEFAULT false,
    "derivedVerdict" "AttendanceVerdict" NOT NULL DEFAULT 'ABSENT',
    "appliedRuleSource" TEXT NOT NULL DEFAULT 'SAFE_DEFAULT_ANY_PRESENCE',
    "appliedMinMinutes" INTEGER,
    "appliedMinPercent" INTEGER,
    "overrideVerdict" "AttendanceVerdict",
    "priorDerivedVerdict" "AttendanceVerdict",
    "overrideByAccountId" TEXT,
    "overrideAt" TIMESTAMP(3),
    "overrideReason" TEXT,
    "participationScore" INTEGER,
    "scoreInputs" JSONB,
    "finalizedAt" TIMESTAMP(3),
    "derivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Certificate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mediaSessionId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "attendanceRecordId" TEXT NOT NULL,
    "subjectKey" TEXT NOT NULL,
    "subjectAccountId" TEXT,
    "subjectGuestId" TEXT,
    "subjectDisplayName" TEXT NOT NULL,
    "criteriaMet" JSONB NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifyTokenHash" TEXT NOT NULL,
    "status" "CertificateStatus" NOT NULL DEFAULT 'ISSUED',
    "revokedAt" TIMESTAMP(3),
    "revokedByAccountId" TEXT,
    "revokeReason" TEXT,
    "issuedByActorType" "AuditActorType" NOT NULL,
    "issuedByAccountId" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Certificate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceExport" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "meetingId" TEXT,
    "mediaSessionId" TEXT,
    "rangeFrom" TIMESTAMP(3),
    "rangeTo" TIMESTAMP(3),
    "filterParticipantKey" TEXT,
    "format" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "exportedByAccountId" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttendanceSegment_organizationId_mediaSessionId_resolvedIde_idx" ON "AttendanceSegment"("organizationId", "mediaSessionId", "resolvedIdentityKey");

-- CreateIndex
CREATE INDEX "AttendanceSegment_organizationId_meetingId_idx" ON "AttendanceSegment"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "AttendanceSegment_mediaSessionId_endedAt_idx" ON "AttendanceSegment"("mediaSessionId", "endedAt");

-- CreateIndex
CREATE INDEX "AttendanceRecord_organizationId_meetingId_idx" ON "AttendanceRecord"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "AttendanceRecord_organizationId_occurrenceId_idx" ON "AttendanceRecord"("organizationId", "occurrenceId");

-- CreateIndex
CREATE INDEX "AttendanceRecord_organizationId_derivedVerdict_idx" ON "AttendanceRecord"("organizationId", "derivedVerdict");

-- CreateIndex
CREATE INDEX "AttendanceRecord_accountId_idx" ON "AttendanceRecord"("accountId");

-- CreateIndex
CREATE INDEX "AttendanceRecord_guestIdentityId_idx" ON "AttendanceRecord"("guestIdentityId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRecord_mediaSessionId_resolvedIdentityKey_key" ON "AttendanceRecord"("mediaSessionId", "resolvedIdentityKey");

-- CreateIndex
CREATE UNIQUE INDEX "Certificate_attendanceRecordId_key" ON "Certificate"("attendanceRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "Certificate_verifyTokenHash_key" ON "Certificate"("verifyTokenHash");

-- CreateIndex
CREATE INDEX "Certificate_organizationId_meetingId_idx" ON "Certificate"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "Certificate_status_idx" ON "Certificate"("status");

-- CreateIndex
CREATE INDEX "Certificate_subjectAccountId_idx" ON "Certificate"("subjectAccountId");

-- CreateIndex
CREATE INDEX "Certificate_subjectGuestId_idx" ON "Certificate"("subjectGuestId");

-- CreateIndex
CREATE UNIQUE INDEX "Certificate_organizationId_mediaSessionId_subjectKey_key" ON "Certificate"("organizationId", "mediaSessionId", "subjectKey");

-- CreateIndex
CREATE INDEX "AttendanceExport_organizationId_createdAt_idx" ON "AttendanceExport"("organizationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "AttendanceExport_organizationId_meetingId_idx" ON "AttendanceExport"("organizationId", "meetingId");

-- AddForeignKey
ALTER TABLE "AttendanceSegment" ADD CONSTRAINT "AttendanceSegment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_attendanceRecordId_fkey" FOREIGN KEY ("attendanceRecordId") REFERENCES "AttendanceRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceExport" ADD CONSTRAINT "AttendanceExport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Feature 013 — attendance & participation tracking (live statements below). The
-- SOURCE OF TRUTH; pasted into the generated 20260612070000_013_attendance/migration.sql
-- tail so `prisma migrate deploy` reproduces them everywhere (Article XVI, the
-- 009/010/012 precedent). APPEND-ONLY: never edit a shipped statement.
-- =============================================================================

-- "AttendanceSegment" — append-only present-interval ledger (FR-002/FR-003,
-- data-model.md "Append-only enforcement"). A segment is OPENED (endedAt NULL) then
-- CLOSED exactly once (endedAt set while OLD.endedAt IS NULL). Reject any UPDATE that
-- touches a row already CLOSED (OLD.endedAt IS NOT NULL); reject ALL DELETE. A
-- reconnect creates a NEW row (never reopens), so the ledger is strictly append-only
-- and the segment-sum is reconstructable/idempotent.
CREATE OR REPLACE FUNCTION attendance_segment_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AttendanceSegment is append-only (feature 013): DELETE refused';
  END IF;
  IF OLD."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'AttendanceSegment closed row is immutable (feature 013): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS attendance_segment_no_mutation ON "AttendanceSegment";
CREATE TRIGGER attendance_segment_no_mutation BEFORE UPDATE OR DELETE ON "AttendanceSegment"
  FOR EACH ROW EXECUTE FUNCTION attendance_segment_append_only();

-- "Certificate" — the issuance facts are immutable (FR-026, data-model.md): forbid an
-- UPDATE that changes mediaSessionId / subjectKey / verifyTokenHash / issuedAt /
-- criteriaMet, and forbid DELETE; permit ONLY the revocation column transition
-- (status -> REVOKED + revokedAt / revokedByAccountId / revokeReason). So a certificate
-- identity can never be silently re-minted, and issued-then-revoked is retained (the
-- trail shows both).
CREATE OR REPLACE FUNCTION certificate_immutable_issuance() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Certificate is append-only (feature 013): DELETE refused';
  END IF;
  IF NEW."mediaSessionId" IS DISTINCT FROM OLD."mediaSessionId"
     OR NEW."subjectKey" IS DISTINCT FROM OLD."subjectKey"
     OR NEW."verifyTokenHash" IS DISTINCT FROM OLD."verifyTokenHash"
     OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"
     OR NEW."criteriaMet" IS DISTINCT FROM OLD."criteriaMet" THEN
    RAISE EXCEPTION 'Certificate issuance facts are immutable (feature 013): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS certificate_no_issuance_change ON "Certificate";
CREATE TRIGGER certificate_no_issuance_change BEFORE UPDATE OR DELETE ON "Certificate"
  FOR EACH ROW EXECUTE FUNCTION certificate_immutable_issuance();
