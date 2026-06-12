-- CreateEnum
CREATE TYPE "ConsentDecision" AS ENUM ('ACCEPT', 'DECLINE', 'WITHDRAW');

-- CreateEnum
CREATE TYPE "ConsentPolicyStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateTable
CREATE TABLE "ConsentPolicy" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "vertical" "TemplateVertical" NOT NULL,
    "audienceRole" "OrgRole",
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "ConsentPolicyStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConsentPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsentPolicyVersion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "bodyI18nKey" TEXT NOT NULL,
    "bodyByLocale" JSONB,
    "acknowledgmentLabelI18nKey" TEXT NOT NULL,
    "publishedByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsentPolicyVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consent_record" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "policyVersionId" TEXT NOT NULL,
    "decision" "ConsentDecision" NOT NULL,
    "subjectType" "AuditActorType" NOT NULL,
    "subjectAccountId" TEXT,
    "subjectGuestId" TEXT,
    "subjectKey" TEXT NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "onBehalfBasis" TEXT,
    "relationship" TEXT,
    "meetingId" TEXT,
    "occurrenceId" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consent_record_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConsentPolicy_organizationId_status_idx" ON "ConsentPolicy"("organizationId", "status");

-- CreateIndex
CREATE INDEX "ConsentPolicy_organizationId_vertical_status_idx" ON "ConsentPolicy"("organizationId", "vertical", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ConsentPolicy_organizationId_key_key" ON "ConsentPolicy"("organizationId", "key");

-- CreateIndex
CREATE INDEX "ConsentPolicyVersion_organizationId_policyId_effectiveFrom_idx" ON "ConsentPolicyVersion"("organizationId", "policyId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "ConsentPolicyVersion_policyId_version_idx" ON "ConsentPolicyVersion"("policyId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ConsentPolicyVersion_policyId_version_key" ON "ConsentPolicyVersion"("policyId", "version");

-- CreateIndex
CREATE INDEX "consent_record_organizationId_subjectKey_policyVersionId_cr_idx" ON "consent_record"("organizationId", "subjectKey", "policyVersionId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "consent_record_organizationId_policyId_subjectKey_createdAt_idx" ON "consent_record"("organizationId", "policyId", "subjectKey", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "consent_record_organizationId_meetingId_createdAt_idx" ON "consent_record"("organizationId", "meetingId", "createdAt");

-- AddForeignKey
ALTER TABLE "ConsentPolicy" ADD CONSTRAINT "ConsentPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentPolicyVersion" ADD CONSTRAINT "ConsentPolicyVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentPolicyVersion" ADD CONSTRAINT "ConsentPolicyVersion_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "ConsentPolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_record" ADD CONSTRAINT "consent_record_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_record" ADD CONSTRAINT "consent_record_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "ConsentPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_record" ADD CONSTRAINT "consent_record_policyVersionId_fkey" FOREIGN KEY ("policyVersionId") REFERENCES "ConsentPolicyVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Feature 012 — CONSENT RECORD append-only enforcement.
-- The trigger TEMPLATE was authored by feature 009 in
-- packages/database/prisma/migrations-extra/append_only.sql (lines 48-63) — the SAME
-- audit_append_only() function, to_regclass-guarded so it is a no-op until this table
-- exists. This feature CREATES consent_record (above), so the guarded block now BINDS.
-- The block is PASTED here (the 009/010 tail-paste precedent — there is no migrate:extra
-- script) so `prisma migrate deploy` reproduces the trigger binding in CI/prod (Article
-- XVI). The shipped append_only.sql statement is NEVER edited. (FR-007/SC-005)
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.consent_record') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS consent_record_no_update ON consent_record';
    EXECUTE 'CREATE TRIGGER consent_record_no_update BEFORE UPDATE ON consent_record
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS consent_record_no_delete ON consent_record';
    EXECUTE 'CREATE TRIGGER consent_record_no_delete BEFORE DELETE ON consent_record
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END;
$$;

