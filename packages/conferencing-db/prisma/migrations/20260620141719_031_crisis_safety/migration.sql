-- CreateEnum
CREATE TYPE "CrisisEscalationKind" AS ENUM ('DUTY_TO_WARN', 'SAFETY_CONCERN', 'EMERGENCY_SERVICES_CONTACTED', 'SELF_HARM_RISK');

-- CreateEnum
CREATE TYPE "CrisisSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "RequiredStepType" ADD VALUE 'LOCATION';
ALTER TYPE "RequiredStepType" ADD VALUE 'EMERGENCY_CONTACT';

-- CreateTable
CREATE TABLE "patient_safety_context" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "subjectKey" TEXT NOT NULL,
    "physicalLocationText" TEXT NOT NULL,
    "emergencyContactName" TEXT,
    "emergencyContactPhone" TEXT,
    "emergencyContactRelationship" TEXT,
    "capturedByAccountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "patient_safety_context_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crisis_event" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "subjectKey" TEXT,
    "safetyContextId" TEXT,
    "escalationKind" "CrisisEscalationKind" NOT NULL,
    "severity" "CrisisSeverity" NOT NULL,
    "note" TEXT,
    "escalatedByAccountId" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "crisis_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_safety_context_organizationId_meetingId_idx" ON "patient_safety_context"("organizationId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "patient_safety_context_meetingId_subjectKey_key" ON "patient_safety_context"("meetingId", "subjectKey");

-- CreateIndex
CREATE INDEX "crisis_event_organizationId_meetingId_createdAt_idx" ON "crisis_event"("organizationId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "crisis_event_organizationId_createdAt_idx" ON "crisis_event"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "crisis_event_meetingId_idempotencyKey_key" ON "crisis_event"("meetingId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "patient_safety_context" ADD CONSTRAINT "patient_safety_context_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_safety_context" ADD CONSTRAINT "patient_safety_context_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crisis_event" ADD CONSTRAINT "crisis_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crisis_event" ADD CONSTRAINT "crisis_event_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crisis_event" ADD CONSTRAINT "crisis_event_safetyContextId_fkey" FOREIGN KEY ("safetyContextId") REFERENCES "patient_safety_context"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =============================================================================
-- Feature 031 — tele-therapy crisis safety. The crisis_event ledger IS the
-- duty-to-warn responder evidence and is APPEND-ONLY: it refuses ANY UPDATE/DELETE
-- (reuse audit_append_only's RAISE — the % refused message names the op; the
-- consent_record / privilege_interval_event precedent). NOTE: patient_safety_context
-- is deliberately NOT triggered — it is MUTABLE (an idempotent upsert on capture,
-- the subject_age_profile precedent). No-op until the table exists; binds thereafter
-- (to_regclass guard). Source of truth: migrations-extra/append_only.sql.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.crisis_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS crisis_event_no_update ON crisis_event';
    EXECUTE 'CREATE TRIGGER crisis_event_no_update BEFORE UPDATE ON crisis_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS crisis_event_no_delete ON crisis_event';
    EXECUTE 'CREATE TRIGGER crisis_event_no_delete BEFORE DELETE ON crisis_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
