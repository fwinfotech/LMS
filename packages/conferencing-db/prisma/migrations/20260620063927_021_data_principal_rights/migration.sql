-- CreateEnum
CREATE TYPE "RightsRequestType" AS ENUM ('ACCESS', 'CORRECTION', 'ERASURE', 'WITHDRAWAL');

-- CreateEnum
CREATE TYPE "RightsRequestStatus" AS ENUM ('RECEIVED', 'IDENTITY_VERIFIED', 'FULFILLED', 'REJECTED');

-- CreateTable
CREATE TABLE "data_principal_rights_request" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestType" "RightsRequestType" NOT NULL,
    "status" "RightsRequestStatus" NOT NULL DEFAULT 'RECEIVED',
    "subjectType" TEXT NOT NULL,
    "subjectAccountId" TEXT,
    "subjectGuestId" TEXT,
    "subjectKey" TEXT NOT NULL,
    "subjectContactHint" TEXT,
    "reason" TEXT,
    "identityVerifiedAt" TIMESTAMP(3),
    "identityVerificationMethod" TEXT,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "overdueFlaggedAt" TIMESTAMP(3),
    "fulfilledAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "erasureExecutionId" TEXT,
    "createdByAccountId" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_principal_rights_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_principal_rights_transition" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fromStatus" "RightsRequestStatus",
    "toStatus" "RightsRequestStatus" NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorAccountId" TEXT,
    "note" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_principal_rights_transition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "data_principal_rights_request_organizationId_status_idx" ON "data_principal_rights_request"("organizationId", "status");

-- CreateIndex
CREATE INDEX "data_principal_rights_request_organizationId_subjectKey_idx" ON "data_principal_rights_request"("organizationId", "subjectKey");

-- CreateIndex
CREATE INDEX "data_principal_rights_request_status_dueAt_idx" ON "data_principal_rights_request"("status", "dueAt");

-- CreateIndex
CREATE INDEX "data_principal_rights_request_organizationId_createdAt_idx" ON "data_principal_rights_request"("organizationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "data_principal_rights_transition_requestId_idx" ON "data_principal_rights_transition"("requestId");

-- CreateIndex
CREATE INDEX "data_principal_rights_transition_organizationId_createdAt_idx" ON "data_principal_rights_transition"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "data_principal_rights_transition_requestId_toStatus_key" ON "data_principal_rights_transition"("requestId", "toStatus");

-- AddForeignKey
ALTER TABLE "data_principal_rights_transition" ADD CONSTRAINT "data_principal_rights_transition_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "data_principal_rights_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only enforcement (feature 021) — SOURCE in migrations-extra/append_only.sql.
-- Pasted here so `prisma migrate deploy` reproduces the triggers in every env (Article XVI).
-- The data_principal_rights_transition ledger is append-only (UPDATE/DELETE refused at the
-- DB level, reusing audit_append_only()). data_principal_rights_request is INTENTIONALLY
-- mutable (the status lifecycle) so it gets NO trigger.
DO $$
BEGIN
  IF to_regclass('public.data_principal_rights_transition') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS data_principal_rights_transition_no_update ON data_principal_rights_transition';
    EXECUTE 'CREATE TRIGGER data_principal_rights_transition_no_update BEFORE UPDATE ON data_principal_rights_transition
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS data_principal_rights_transition_no_delete ON data_principal_rights_transition';
    EXECUTE 'CREATE TRIGGER data_principal_rights_transition_no_delete BEFORE DELETE ON data_principal_rights_transition
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
