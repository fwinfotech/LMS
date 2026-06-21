-- Feature 009 — tamper-evident audit log: per-organization append-only hash
-- chain + DB-enforced append-only triggers.
--
-- ADDITIVE only: three columns on the existing "AuditEvent" + the "AuditChainHead"
-- bookkeeping table + the structural anti-fork unique index. NOT NULL columns
-- carry a safe default so the ALTER succeeds on a fresh (empty) table.
--
-- The trigger / structural-index / consent-template / recording-table block at
-- the tail is the SOURCE OF TRUTH from prisma/migrations-extra/append_only.sql,
-- pasted here so `prisma migrate deploy` reproduces it in every environment
-- (Article XVI, the identity/lobby precedent).

-- AlterTable
ALTER TABLE "AuditEvent" ADD COLUMN     "hash" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "prevHash" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "sequence" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "AuditChainHead" (
    "chainKey" TEXT NOT NULL,
    "lastSequence" INTEGER NOT NULL DEFAULT 0,
    "lastHash" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuditChainHead_pkey" PRIMARY KEY ("chainKey")
);

-- CreateIndex
CREATE INDEX "AuditEvent_organizationId_sequence_idx" ON "AuditEvent"("organizationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "AuditEvent_organizationId_sequence_key" ON "AuditEvent"("organizationId", "sequence");

-- =============================================================================
-- Append-only enforcement (source of truth: migrations-extra/append_only.sql).
-- =============================================================================

-- AUDIT LOG — append-only at the DB level (FR-006/FR-007; US2). INSERT + SELECT
-- remain permitted; UPDATE and DELETE are refused by the database itself.
CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AuditEvent is append-only (feature 009): % refused', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_event_no_update ON "AuditEvent";
CREATE TRIGGER audit_event_no_update BEFORE UPDATE ON "AuditEvent"
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
DROP TRIGGER IF EXISTS audit_event_no_delete ON "AuditEvent";
CREATE TRIGGER audit_event_no_delete BEFORE DELETE ON "AuditEvent"
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();

-- Structural anti-fork guard extended to the org-less '__account__' chain.
CREATE UNIQUE INDEX IF NOT EXISTS audit_event_chain_seq
  ON "AuditEvent" (COALESCE("organizationId", '__account__'), "sequence");

-- CONSENT RECORD — the SAME append-only template, authored here for feature 012's
-- table; applied ONLY when 012 has created it (FR-008; US2-AS4). No-op until then.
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

-- RECORDING tables (feature 008 — triggers DEFERRED to 009, now delivered).
--   "Recording": refuse DELETE always. The integrity PROOF is immutable once set:
--   contentHash never re-written to a different value; integrityVerifiedAt never
--   cleared to NULL; integrityMismatch never reset true→false (cannot falsify a
--   result to hide tampering). The legitimate verify flow (advance
--   integrityVerifiedAt, flip integrityMismatch false→true) and all other writes
--   (status / retention / legalHold / storageKey) still succeed.
CREATE OR REPLACE FUNCTION recording_immutable_integrity() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- A FINALIZED recording (contentHash set) is immutable custody and must
    -- never be deleted (retention NULLs storageKey via UPDATE, FR-022). A
    -- never-finalized row (no proof, e.g. a PENDING row that lost a start race)
    -- may be cleaned up.
    IF OLD."contentHash" IS NOT NULL THEN
      RAISE EXCEPTION 'Recording with a contentHash is append-only (feature 009): DELETE refused';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."contentHash" IS NOT NULL
     AND NEW."contentHash" IS DISTINCT FROM OLD."contentHash" THEN
    RAISE EXCEPTION 'Recording contentHash is immutable (feature 009): UPDATE refused';
  END IF;
  IF OLD."integrityVerifiedAt" IS NOT NULL
     AND NEW."integrityVerifiedAt" IS NULL THEN
    RAISE EXCEPTION 'Recording integrityVerifiedAt cannot be cleared (feature 009): UPDATE refused';
  END IF;
  IF OLD."integrityMismatch" = TRUE AND NEW."integrityMismatch" = FALSE THEN
    RAISE EXCEPTION 'Recording integrityMismatch cannot be reset (feature 009): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS recording_no_integrity_change ON "Recording";
CREATE TRIGGER recording_no_integrity_change BEFORE UPDATE OR DELETE ON "Recording"
  FOR EACH ROW EXECUTE FUNCTION recording_immutable_integrity();

--   "RecordingLifecycleEvent" / "RecordingAccessEvent" — append-only.
CREATE OR REPLACE FUNCTION recording_event_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (feature 009): % refused', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS recording_lifecycle_event_no_mutation ON "RecordingLifecycleEvent";
CREATE TRIGGER recording_lifecycle_event_no_mutation BEFORE UPDATE OR DELETE ON "RecordingLifecycleEvent"
  FOR EACH ROW EXECUTE FUNCTION recording_event_append_only();
DROP TRIGGER IF EXISTS recording_access_event_no_mutation ON "RecordingAccessEvent";
CREATE TRIGGER recording_access_event_no_mutation BEFORE UPDATE OR DELETE ON "RecordingAccessEvent"
  FOR EACH ROW EXECUTE FUNCTION recording_event_append_only();
