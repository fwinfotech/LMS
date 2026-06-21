-- CreateEnum
CREATE TYPE "ClinicalRecordType" AS ENUM ('SCREENING', 'SOAP_NOTE', 'TREATMENT_PLAN');

-- CreateEnum
CREATE TYPE "ClinicalRecordStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETENTION_DELETED');

-- CreateEnum
CREATE TYPE "ClinicalAccessEventType" AS ENUM ('CREATED', 'AMENDED', 'ACCESSED', 'ACCESS_DENIED', 'SCREENING_SCORED', 'DIAGNOSIS_CODED', 'RETENTION_DELETED', 'LEGAL_HOLD_SUPPRESSED');

-- CreateTable
CREATE TABLE "clinical_record" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subjectKey" TEXT NOT NULL,
    "recordType" "ClinicalRecordType" NOT NULL,
    "authorAccountId" TEXT NOT NULL,
    "meetingId" TEXT,
    "occurrenceId" TEXT,
    "currentVersionId" TEXT,
    "status" "ClinicalRecordStatus" NOT NULL DEFAULT 'DRAFT',
    "retentionDueAt" TIMESTAMP(3),
    "legalHold" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "clinical_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_note_version" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "versionSequence" INTEGER NOT NULL,
    "supersedesVersionId" TEXT,
    "amendmentReason" TEXT,
    "storageKey" TEXT,
    "contentHash" TEXT NOT NULL,
    "structuredScore" JSONB,
    "icd10Codes" JSONB,
    "authorAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "clinical_note_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_access_event" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "versionId" TEXT,
    "eventType" "ClinicalAccessEventType" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorAccountId" TEXT,
    "actorGuestId" TEXT,
    "reason" TEXT,
    "contentHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "clinical_access_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "clinical_record_currentVersionId_key" ON "clinical_record"("currentVersionId");

-- CreateIndex
CREATE INDEX "clinical_record_organizationId_subjectKey_createdAt_idx" ON "clinical_record"("organizationId", "subjectKey", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "clinical_record_organizationId_authorAccountId_createdAt_idx" ON "clinical_record"("organizationId", "authorAccountId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "clinical_record_organizationId_meetingId_idx" ON "clinical_record"("organizationId", "meetingId");

-- CreateIndex
CREATE INDEX "clinical_record_status_retentionDueAt_idx" ON "clinical_record"("status", "retentionDueAt");

-- CreateIndex
CREATE INDEX "clinical_note_version_organizationId_recordId_versionSequen_idx" ON "clinical_note_version"("organizationId", "recordId", "versionSequence");

-- CreateIndex
CREATE UNIQUE INDEX "clinical_note_version_recordId_versionSequence_key" ON "clinical_note_version"("recordId", "versionSequence");

-- CreateIndex
CREATE INDEX "clinical_access_event_organizationId_recordId_createdAt_idx" ON "clinical_access_event"("organizationId", "recordId", "createdAt");

-- CreateIndex
CREATE INDEX "clinical_access_event_organizationId_createdAt_idx" ON "clinical_access_event"("organizationId", "createdAt");

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES "clinical_note_version"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_note_version" ADD CONSTRAINT "clinical_note_version_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_note_version" ADD CONSTRAINT "clinical_note_version_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "clinical_record"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_access_event" ADD CONSTRAINT "clinical_access_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_access_event" ADD CONSTRAINT "clinical_access_event_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "clinical_record"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 035 — tele-therapy clinical documentation. The clinical_note_version
-- ledger IS the versioned clinical-body custody (storageKey + contentHash + the
-- PII-free structuredScore + validated icd10Codes) and the clinical_access_event
-- ledger IS the access/custody/retention evidence — BOTH are APPEND-ONLY (INV-1/INV-4):
-- they refuse ANY UPDATE/DELETE (reuse audit_append_only's RAISE — the % refused
-- message names the op; the consent_record / crisis_event / ai_transcription_event
-- precedent). An amendment is a NEW clinical_note_version (versionSequence + 1,
-- supersedesVersionId); the original row + its encrypted blob + contentHash are RETAINED
-- immutably. The retention sweep deletes the OBJECT-STORE BLOB (idempotent) + flips the
-- MUTABLE clinical_record.status -> RETENTION_DELETED; the version row (incl. its
-- contentHash) + the access ledger SURVIVE (FR-009/INV-5). NOTE: clinical_record is
-- deliberately NOT triggered — it is MUTABLE (status, currentVersionId pointer,
-- retention/legal-hold). PII-free by construction (the typed clinical-events.ts builders
-- carry only ids / subjectKey / recordType / contentHash / structuredScore / reason —
-- NEVER the clinical free-text body, the raw answers, or a patient name). These statements
-- are the SOURCE OF TRUTH mirrored into migrations-extra/append_only.sql (Article XVI).
-- APPEND-ONLY: never edit a shipped statement.
-- =============================================================================
DROP TRIGGER IF EXISTS clinical_note_version_no_update ON clinical_note_version;
CREATE TRIGGER clinical_note_version_no_update BEFORE UPDATE ON clinical_note_version
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
DROP TRIGGER IF EXISTS clinical_note_version_no_delete ON clinical_note_version;
CREATE TRIGGER clinical_note_version_no_delete BEFORE DELETE ON clinical_note_version
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();

DROP TRIGGER IF EXISTS clinical_access_event_no_update ON clinical_access_event;
CREATE TRIGGER clinical_access_event_no_update BEFORE UPDATE ON clinical_access_event
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
DROP TRIGGER IF EXISTS clinical_access_event_no_delete ON clinical_access_event;
CREATE TRIGGER clinical_access_event_no_delete BEFORE DELETE ON clinical_access_event
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
