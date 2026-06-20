-- CreateEnum
CREATE TYPE "ErasureStatus" AS ENUM ('EXECUTED', 'PARTIAL', 'NOOP');

-- CreateEnum
CREATE TYPE "ErasureDomain" AS ENUM ('ACCOUNT', 'GUEST', 'CHAT', 'RECORDING', 'FILE', 'ATTENDANCE');

-- CreateEnum
CREATE TYPE "ErasureItemAction" AS ENUM ('PSEUDONYMIZED', 'TOMBSTONED', 'DELETED', 'NONE', 'FAILED');

-- CreateTable
CREATE TABLE "erasure_execution" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "subjectKey" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectAccountId" TEXT,
    "subjectGuestId" TEXT,
    "reason" TEXT,
    "status" "ErasureStatus" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erasure_execution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "erasure_item" (
    "id" TEXT NOT NULL,
    "executionId" TEXT NOT NULL,
    "domain" "ErasureDomain" NOT NULL,
    "action" "ErasureItemAction" NOT NULL,
    "affectedCount" INTEGER NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erasure_item_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "erasure_execution_organizationId_subjectKey_idx" ON "erasure_execution"("organizationId", "subjectKey");

-- CreateIndex
CREATE UNIQUE INDEX "erasure_execution_organizationId_requestId_key" ON "erasure_execution"("organizationId", "requestId");

-- CreateIndex
CREATE INDEX "erasure_item_executionId_idx" ON "erasure_item"("executionId");

-- AddForeignKey
ALTER TABLE "erasure_item" ADD CONSTRAINT "erasure_item_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "erasure_execution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only enforcement (feature 020) — SOURCE in migrations-extra/append_only.sql.
-- Pasted here so `prisma migrate deploy` reproduces the triggers in every env (Article XVI).
DO $$
BEGIN
  IF to_regclass('public.erasure_execution') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS erasure_execution_no_update ON erasure_execution';
    EXECUTE 'CREATE TRIGGER erasure_execution_no_update BEFORE UPDATE ON erasure_execution
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS erasure_execution_no_delete ON erasure_execution';
    EXECUTE 'CREATE TRIGGER erasure_execution_no_delete BEFORE DELETE ON erasure_execution
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.erasure_item') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS erasure_item_no_update ON erasure_item';
    EXECUTE 'CREATE TRIGGER erasure_item_no_update BEFORE UPDATE ON erasure_item
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS erasure_item_no_delete ON erasure_item';
    EXECUTE 'CREATE TRIGGER erasure_item_no_delete BEFORE DELETE ON erasure_item
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
