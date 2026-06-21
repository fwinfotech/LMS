-- CreateEnum
CREATE TYPE "InteropExportKind" AS ENUM ('FHIR_BUNDLE', 'LEGAL_DMS', 'LMS_GRADE_PASSBACK');

-- CreateEnum
CREATE TYPE "InteropExportStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "InteropImportKind" AS ENUM ('CLIENT_ROSTER', 'STUDENT_ROSTER', 'GUEST_LIST');

-- CreateEnum
CREATE TYPE "InteropImportStatus" AS ENUM ('PENDING', 'DRY_RUN', 'APPLIED', 'FAILED');

-- CreateEnum
CREATE TYPE "InteropRowOutcome" AS ENUM ('VALID', 'INVALID', 'APPLIED', 'SKIPPED');

-- CreateTable
CREATE TABLE "interop_export_job" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "InteropExportKind" NOT NULL,
    "status" "InteropExportStatus" NOT NULL DEFAULT 'PENDING',
    "params" JSONB NOT NULL,
    "resultRef" TEXT,
    "resultSha256" TEXT,
    "resultBytes" INTEGER,
    "recordCount" INTEGER,
    "failureCode" TEXT,
    "requestedByAccountId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "interop_export_job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interop_import_job" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "InteropImportKind" NOT NULL,
    "status" "InteropImportStatus" NOT NULL DEFAULT 'PENDING',
    "dryRun" BOOLEAN NOT NULL,
    "sourceSha256" TEXT NOT NULL,
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "validRows" INTEGER NOT NULL DEFAULT 0,
    "invalidRows" INTEGER NOT NULL DEFAULT 0,
    "appliedRows" INTEGER NOT NULL DEFAULT 0,
    "skippedRows" INTEGER NOT NULL DEFAULT 0,
    "failureCode" TEXT,
    "requestedByAccountId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "interop_import_job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interop_import_row" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "rowIndex" INTEGER NOT NULL,
    "rowSha256" TEXT NOT NULL,
    "outcome" "InteropRowOutcome" NOT NULL,
    "errorCode" TEXT,
    "createdRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "interop_import_row_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "interop_export_job_organizationId_kind_createdAt_idx" ON "interop_export_job"("organizationId", "kind", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "interop_export_job_organizationId_status_idx" ON "interop_export_job"("organizationId", "status");

-- CreateIndex
CREATE INDEX "interop_import_job_organizationId_kind_createdAt_idx" ON "interop_import_job"("organizationId", "kind", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "interop_import_job_organizationId_status_idx" ON "interop_import_job"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "interop_import_job_organizationId_sourceSha256_dryRun_key" ON "interop_import_job"("organizationId", "sourceSha256", "dryRun");

-- CreateIndex
CREATE INDEX "interop_import_row_organizationId_jobId_rowIndex_idx" ON "interop_import_row"("organizationId", "jobId", "rowIndex");

-- CreateIndex
CREATE UNIQUE INDEX "interop_import_row_jobId_rowIndex_key" ON "interop_import_row"("jobId", "rowIndex");

-- AddForeignKey
ALTER TABLE "interop_export_job" ADD CONSTRAINT "interop_export_job_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interop_import_job" ADD CONSTRAINT "interop_import_job_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interop_import_row" ADD CONSTRAINT "interop_import_row_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interop_import_row" ADD CONSTRAINT "interop_import_row_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "interop_import_job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 039 — interop_import_row append-only trigger (FR-010/FR-012). The
-- PII-minimized per-row import-outcome ledger is tamper-evident: UPDATE/DELETE are
-- refused at the DB level (reuses audit_append_only() from feature 009; the
-- poll_vote / qa_upvote template). interop_export_job / interop_import_job are
-- INTENTIONALLY MUTABLE (the per-job state machine) — no trigger. Source of truth:
-- migrations-extra/append_only.sql (Article XVI, the 009/013/027/038 precedent).
-- =============================================================================
DROP TRIGGER IF EXISTS interop_import_row_no_update ON interop_import_row;
CREATE TRIGGER interop_import_row_no_update BEFORE UPDATE ON interop_import_row
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
DROP TRIGGER IF EXISTS interop_import_row_no_delete ON interop_import_row;
CREATE TRIGGER interop_import_row_no_delete BEFORE DELETE ON interop_import_row
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
