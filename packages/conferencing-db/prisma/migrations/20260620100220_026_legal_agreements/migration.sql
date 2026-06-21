-- CreateEnum
CREATE TYPE "LegalAgreementType" AS ENUM ('TOS', 'PRIVACY', 'DPA', 'OTHER');

-- CreateEnum
CREATE TYPE "LegalAgreementStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateTable
CREATE TABLE "LegalAgreement" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "agreementType" "LegalAgreementType" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "LegalAgreementStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegalAgreement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalAgreementVersion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "agreementId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "bodyI18nKey" TEXT NOT NULL,
    "bodyByLocale" JSONB,
    "publishedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegalAgreementVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_agreement_acceptance" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "agreementId" TEXT NOT NULL,
    "agreementVersionId" TEXT NOT NULL,
    "acceptedByAccountId" TEXT NOT NULL,
    "signerName" TEXT,
    "signerTitle" TEXT,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_agreement_acceptance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LegalAgreement_organizationId_status_idx" ON "LegalAgreement"("organizationId", "status");

-- CreateIndex
CREATE INDEX "LegalAgreement_organizationId_agreementType_status_idx" ON "LegalAgreement"("organizationId", "agreementType", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LegalAgreement_organizationId_key_key" ON "LegalAgreement"("organizationId", "key");

-- CreateIndex
CREATE INDEX "LegalAgreementVersion_organizationId_agreementId_effectiveF_idx" ON "LegalAgreementVersion"("organizationId", "agreementId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "LegalAgreementVersion_agreementId_version_idx" ON "LegalAgreementVersion"("agreementId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "LegalAgreementVersion_agreementId_version_key" ON "LegalAgreementVersion"("agreementId", "version");

-- CreateIndex
CREATE INDEX "legal_agreement_acceptance_organizationId_agreementId_accep_idx" ON "legal_agreement_acceptance"("organizationId", "agreementId", "acceptedAt" DESC);

-- CreateIndex
CREATE INDEX "legal_agreement_acceptance_organizationId_agreementVersionI_idx" ON "legal_agreement_acceptance"("organizationId", "agreementVersionId", "acceptedAt" DESC);

-- AddForeignKey
ALTER TABLE "LegalAgreement" ADD CONSTRAINT "LegalAgreement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalAgreementVersion" ADD CONSTRAINT "LegalAgreementVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalAgreementVersion" ADD CONSTRAINT "LegalAgreementVersion_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "LegalAgreement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_agreement_acceptance" ADD CONSTRAINT "legal_agreement_acceptance_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_agreement_acceptance" ADD CONSTRAINT "legal_agreement_acceptance_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "LegalAgreement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_agreement_acceptance" ADD CONSTRAINT "legal_agreement_acceptance_agreementVersionId_fkey" FOREIGN KEY ("agreementVersionId") REFERENCES "LegalAgreementVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Feature 026 — versioned legal agreements + Trust Center append-only enforcement.
-- Pasted from migrations-extra/append_only.sql so `prisma migrate deploy`
-- reproduces it everywhere (Article XVI, the 009/012/020 precedent). The
-- legal_agreement_acceptance table is the APPEND-ONLY org-acceptance trail:
-- UPDATE/DELETE are refused at the DB level via the shared audit_append_only().
-- LegalAgreement (mutable status flip) + LegalAgreementVersion (immutable-by-
-- convention; a new version is a new row) are INTENTIONALLY left without a trigger.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.legal_agreement_acceptance') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS legal_agreement_acceptance_no_update ON legal_agreement_acceptance';
    EXECUTE 'CREATE TRIGGER legal_agreement_acceptance_no_update BEFORE UPDATE ON legal_agreement_acceptance
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS legal_agreement_acceptance_no_delete ON legal_agreement_acceptance';
    EXECUTE 'CREATE TRIGGER legal_agreement_acceptance_no_delete BEFORE DELETE ON legal_agreement_acceptance
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
