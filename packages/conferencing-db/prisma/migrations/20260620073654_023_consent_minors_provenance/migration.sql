-- CreateEnum
CREATE TYPE "ConsentAgeBand" AS ENUM ('UNDER_13', 'AGE_13_17', 'ADULT', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "GuardianVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- AlterTable
ALTER TABLE "consent_record" ADD COLUMN     "acknowledgmentMethod" TEXT,
ADD COLUMN     "acknowledgmentText" TEXT,
ADD COLUMN     "presentedLocale" TEXT;

-- CreateTable
CREATE TABLE "subject_age_profile" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subjectKey" TEXT NOT NULL,
    "subjectType" "AuditActorType" NOT NULL,
    "subjectAccountId" TEXT,
    "subjectGuestId" TEXT,
    "ageBand" "ConsentAgeBand" NOT NULL,
    "isMinor" BOOLEAN NOT NULL,
    "dateOfBirth" TIMESTAMP(3),
    "declaredByAccountId" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subject_age_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guardian_consent_verification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subjectKey" TEXT NOT NULL,
    "subjectType" "AuditActorType" NOT NULL,
    "subjectAccountId" TEXT,
    "subjectGuestId" TEXT,
    "policyId" TEXT NOT NULL,
    "policyVersionId" TEXT NOT NULL,
    "guardianActorType" "AuditActorType" NOT NULL,
    "guardianAccountId" TEXT,
    "guardianGuestId" TEXT,
    "guardianRelationship" TEXT,
    "status" "GuardianVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "method" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "declaredByAccountId" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guardian_consent_verification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "subject_age_profile_organizationId_isMinor_idx" ON "subject_age_profile"("organizationId", "isMinor");

-- CreateIndex
CREATE UNIQUE INDEX "subject_age_profile_organizationId_subjectKey_key" ON "subject_age_profile"("organizationId", "subjectKey");

-- CreateIndex
CREATE INDEX "guardian_consent_verification_organizationId_subjectKey_pol_idx" ON "guardian_consent_verification"("organizationId", "subjectKey", "policyVersionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "guardian_consent_verification_organizationId_subjectKey_pol_key" ON "guardian_consent_verification"("organizationId", "subjectKey", "policyVersionId");

-- AddForeignKey
ALTER TABLE "subject_age_profile" ADD CONSTRAINT "subject_age_profile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guardian_consent_verification" ADD CONSTRAINT "guardian_consent_verification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guardian_consent_verification" ADD CONSTRAINT "guardian_consent_verification_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "ConsentPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guardian_consent_verification" ADD CONSTRAINT "guardian_consent_verification_policyVersionId_fkey" FOREIGN KEY ("policyVersionId") REFERENCES "ConsentPolicyVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Feature 023 — verifiable parental consent + age-gating. The
-- guardian_consent_verification ceremony is APPEND-ONLY + STATE-GUARDED: once a
-- row reaches VERIFIED it can never be reverted (status moved away from VERIFIED)
-- and verifiedAt can never be cleared; the row can never be DELETEd. A PENDING
-- ceremony may still transition to VERIFIED or REJECTED, and a REJECTED ceremony
-- is a terminal record. subject_age_profile is INTENTIONALLY mutable (an
-- idempotent upsert on re-declaration) so it gets NO trigger. The to_regclass
-- guard makes this idempotent + safe to re-run (the recording_immutable_integrity
-- / breach_notification precedent). Mirrors the migrations-extra/append_only.sql
-- feature-023 block.
-- =============================================================================
CREATE OR REPLACE FUNCTION guardian_verification_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GuardianConsentVerification is append-only (feature 023): DELETE refused';
  END IF;
  IF OLD."status" = 'VERIFIED' AND NEW."status" <> 'VERIFIED' THEN
    RAISE EXCEPTION 'GuardianConsentVerification cannot revert from VERIFIED (feature 023): UPDATE refused';
  END IF;
  IF OLD."verifiedAt" IS NOT NULL AND NEW."verifiedAt" IS NULL THEN
    RAISE EXCEPTION 'GuardianConsentVerification verifiedAt cannot be cleared (feature 023): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF to_regclass('public.guardian_consent_verification') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS guardian_verification_no_revert ON guardian_consent_verification';
    EXECUTE 'CREATE TRIGGER guardian_verification_no_revert BEFORE UPDATE OR DELETE ON guardian_consent_verification
             FOR EACH ROW EXECUTE FUNCTION guardian_verification_immutable()';
  END IF;
END $$;
