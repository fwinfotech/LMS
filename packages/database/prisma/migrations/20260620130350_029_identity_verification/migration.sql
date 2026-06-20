-- CreateEnum
CREATE TYPE "IdentityVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateTable
CREATE TABLE "identity_verification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "subjectKey" TEXT NOT NULL,
    "subjectType" "AuditActorType" NOT NULL,
    "subjectAccountId" TEXT,
    "subjectGuestId" TEXT,
    "status" "IdentityVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "method" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectedReason" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "identity_verification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "identity_verification_organizationId_meetingId_subjectKey_s_idx" ON "identity_verification"("organizationId", "meetingId", "subjectKey", "status");

-- CreateIndex
CREATE UNIQUE INDEX "identity_verification_organizationId_meetingId_subjectKey_key" ON "identity_verification"("organizationId", "meetingId", "subjectKey");

-- AddForeignKey
ALTER TABLE "identity_verification" ADD CONSTRAINT "identity_verification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_verification" ADD CONSTRAINT "identity_verification_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 029 — verified party/witness identity. The identity_verification ledger
-- is APPEND-ONLY + STATE-GUARDED: once a row reaches VERIFIED it can never be reverted
-- (status moved away from VERIFIED) and verifiedAt can never be cleared; the row can
-- never be DELETEd (the guardian_verification_immutable / recording_immutable_integrity
-- precedent — a BEFORE UPDATE/DELETE trigger that RAISEs). A PENDING row may still
-- transition to VERIFIED or REJECTED (the legitimate proofing completion still works).
-- Mirrored in migrations-extra/append_only.sql (the to_regclass-guarded re-runnable block).
-- =============================================================================
CREATE OR REPLACE FUNCTION identity_verification_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'IdentityVerification is append-only (feature 029): DELETE refused';
  END IF;
  IF OLD."status" = 'VERIFIED' AND NEW."status" <> 'VERIFIED' THEN
    RAISE EXCEPTION 'IdentityVerification cannot revert from VERIFIED (feature 029): UPDATE refused';
  END IF;
  IF OLD."verifiedAt" IS NOT NULL AND NEW."verifiedAt" IS NULL THEN
    RAISE EXCEPTION 'IdentityVerification verifiedAt cannot be cleared (feature 029): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF to_regclass('public.identity_verification') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS identity_verification_no_revert ON identity_verification';
    EXECUTE 'CREATE TRIGGER identity_verification_no_revert BEFORE UPDATE OR DELETE ON identity_verification
             FOR EACH ROW EXECUTE FUNCTION identity_verification_immutable()';
  END IF;
END $$;
