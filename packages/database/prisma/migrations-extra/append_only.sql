-- Non-declarative constraints (Art. II/IX). Applied AFTER `prisma migrate deploy` by db:extra.
-- Idempotent: safe to re-run.

-- Block any UPDATE/DELETE on append-only tables, enforced in the DB independent of app code.
CREATE OR REPLACE FUNCTION lumen_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only: % on % is not permitted', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_no_update ON audit_log;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION lumen_block_mutation();

DROP TRIGGER IF EXISTS audit_log_no_delete ON audit_log;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION lumen_block_mutation();

DROP TRIGGER IF EXISTS consent_record_no_update ON consent_record;
CREATE TRIGGER consent_record_no_update BEFORE UPDATE ON consent_record
  FOR EACH ROW EXECUTE FUNCTION lumen_block_mutation();

DROP TRIGGER IF EXISTS consent_record_no_delete ON consent_record;
CREATE TRIGGER consent_record_no_delete BEFORE DELETE ON consent_record
  FOR EACH ROW EXECUTE FUNCTION lumen_block_mutation();

-- 042: refund is an immutable money ledger (Art. II/IX). Written once, never mutated — except the async
-- credit-note ref stamp-back (the 038 worker raises the CRN after the refund row commits, then records the
-- number). The stamp is therefore done via a TRUNCATE-bypassing service path; the trigger blocks all other
-- UPDATE/DELETE. To keep the ledger append-only while still allowing the one-time creditNoteRef stamp, the
-- trigger blocks UPDATEs that change any column OTHER than credit_note_ref (and blocks all DELETEs).
CREATE OR REPLACE FUNCTION lumen_block_refund_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'append-only: DELETE on refund is not permitted'
      USING ERRCODE = 'check_violation';
  END IF;
  -- UPDATE: permit only a one-time credit_note_ref stamp (was NULL → now set); reject everything else.
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.payment_id IS DISTINCT FROM OLD.payment_id
     OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
     OR NEW.refund_intent_key IS DISTINCT FROM OLD.refund_intent_key
     OR NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.provider_ref IS DISTINCT FROM OLD.provider_ref
     OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR OLD.credit_note_ref IS NOT NULL THEN
    RAISE EXCEPTION 'append-only: refund is immutable (only a one-time credit_note_ref stamp is allowed)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS refund_append_only ON refund;
CREATE TRIGGER refund_append_only BEFORE UPDATE OR DELETE ON refund
  FOR EACH ROW EXECUTE FUNCTION lumen_block_refund_mutation();

-- 049: moderation_action is an immutable hide/remove/restore history (Art. II/IX). No update/delete.
DROP TRIGGER IF EXISTS moderation_action_no_update ON moderation_action;
CREATE TRIGGER moderation_action_no_update BEFORE UPDATE ON moderation_action
  FOR EACH ROW EXECUTE FUNCTION lumen_block_mutation();

DROP TRIGGER IF EXISTS moderation_action_no_delete ON moderation_action;
CREATE TRIGGER moderation_action_no_delete BEFORE DELETE ON moderation_action
  FOR EACH ROW EXECUTE FUNCTION lumen_block_mutation();

-- Safety-delay: a scheduled purge cannot be back-dated (destructive lifecycle, owned by 026).
-- purge_after, when set, must be at least the minimum safety window after the record was created.
ALTER TABLE consent_record DROP CONSTRAINT IF EXISTS consent_purge_safety_delay;
ALTER TABLE consent_record ADD CONSTRAINT consent_purge_safety_delay
  CHECK (purge_after IS NULL OR purge_after >= created_at + INTERVAL '7 days');

-- At most one PENDING invitation per (tenant, email) (FR-009 dedup, race-safe at the DB).
-- Partial unique index — not expressible via Prisma @@unique, so it lives here. Idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS invitation_one_pending_per_email
  ON invitation (tenant_id, email)
  WHERE status = 'pending';

-- At most one ACTIVE legal hold per (tenant, subject) (037, FR-016, race-safe at the DB). A hold is
-- active while lifted_at IS NULL. Partial unique — not expressible via Prisma @@unique, so it lives here.
CREATE UNIQUE INDEX IF NOT EXISTS legal_hold_one_active_per_subject
  ON legal_hold (tenant_id, subject_id)
  WHERE lifted_at IS NULL;

-- At most one ACTIVE seat assignment per (tenant, pool, learner) (041, INV-SEAT-IDEMPOTENT, race-safe at
-- the DB). An assignment is active while status='assigned'; a revoked row is retained for reassignment, so
-- the same learner may be reassigned after a prior assignment is revoked. Partial unique — not expressible
-- via Prisma @@unique, so it lives here. Backstops the pool FOR UPDATE lock against the last-seat race.
CREATE UNIQUE INDEX IF NOT EXISTS seat_assignment_active_uq
  ON seat_assignment (tenant_id, pool_id, learner_id)
  WHERE status = 'assigned';

-- ============================================================================
-- 047 search-engine-ranking — Postgres FTS index plumbing (behind 014's SearchPort).
-- Real ranked/fuzzy/faceted search on local Postgres only (no external engine). Idempotent.
-- ============================================================================

-- Trigram matching for typo tolerance + typeahead; unaccent for accent-insensitive (neutral) analysis.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- Weighted tsvector for relevance ranking over title (A) + description (B) + category (C). Per-document
-- analyzer config column drives ts_rank: English uses the `english` config; everything else (incl. Hindi)
-- uses `simple` + unaccent — Postgres ships no Hindi stemmer, so Hindi is matched word-for-word, accent-
-- and case-folded (documented neutral fallback; see analyzerLocaleFor). The vector is maintained by a
-- BEFORE INSERT/UPDATE trigger so the search read path never recomputes it.
ALTER TABLE search_document ADD COLUMN IF NOT EXISTS search_vector tsvector;

CREATE OR REPLACE FUNCTION lumen_search_document_vector() RETURNS trigger AS $$
DECLARE
  cfg regconfig;
BEGIN
  -- Map the document's analyzer locale to a Postgres ts config. Only `english` is a real stemming config;
  -- `hi`/`neutral` fall back to `simple` (accent-folded via unaccent) — the honest non-English approach.
  IF NEW.analyzer_locale = 'en' THEN
    cfg := 'english'::regconfig;
  ELSE
    cfg := 'simple'::regconfig;
  END IF;
  NEW.search_vector :=
    setweight(to_tsvector(cfg, unaccent(coalesce(NEW.title, ''))), 'A') ||
    setweight(to_tsvector(cfg, unaccent(coalesce(NEW.description, ''))), 'B') ||
    setweight(to_tsvector(cfg, unaccent(coalesce(NEW.category, ''))), 'C');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS search_document_vector_trg ON search_document;
CREATE TRIGGER search_document_vector_trg BEFORE INSERT OR UPDATE ON search_document
  FOR EACH ROW EXECUTE FUNCTION lumen_search_document_vector();

-- GIN index for ranked full-text relevance (ts_rank over the weighted vector).
CREATE INDEX IF NOT EXISTS search_document_vector_gin
  ON search_document USING gin (search_vector);

-- An IMMUTABLE accent+case fold so it is usable in index expressions and trigram queries (the built-in
-- unaccent() is only STABLE — not index-safe). Used by the trigram indexes and by the adapter's fuzzy
-- predicate so the index is hit.
CREATE OR REPLACE FUNCTION lumen_immutable_unaccent(text)
  RETURNS text AS $$
  SELECT lower(public.unaccent('public.unaccent'::regdictionary, $1))
$$ LANGUAGE sql IMMUTABLE;

-- GIN trigram indexes for typo-tolerant matching (similarity / %) + prefix typeahead on the title.
CREATE INDEX IF NOT EXISTS search_document_title_trgm
  ON search_document USING gin (lumen_immutable_unaccent(title) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS search_document_description_trgm
  ON search_document USING gin (lumen_immutable_unaccent(description) gin_trgm_ops);

-- =============================================================================
-- ===== VideoMeet (conferencing) append-only triggers — merged on consolidation M2
-- Ported from the former packages/conferencing-db/prisma/migrations-extra/append_only.sql.
-- Collider tables retargeted to their vm_* names: Recording→vm_recording,
-- Certificate→vm_certificate, consent_record→vm_consent_record,
-- abuse_report→vm_abuse_report, coupon_redemption→vm_coupon_redemption.
-- VM trigger FUNCTION names (audit_append_only, recording_immutable_integrity, …) do
-- NOT collide with Lumen's (lumen_block_mutation, …). All statements idempotent.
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

-- Structural anti-fork guard extended to the org-less '__account__' chain
-- (R-B/R-C). The Prisma @@unique([organizationId, sequence]) covers org chains;
-- this COALESCE index also guards the NULL-org account chain.
CREATE UNIQUE INDEX IF NOT EXISTS audit_event_chain_seq
  ON "AuditEvent" (COALESCE("organizationId", '__account__'), "sequence");

-- CONSENT RECORD — the SAME append-only template, authored here for feature 012's
-- table; applied ONLY when 012 has created it (FR-008; US2-AS4). Reuses the
-- audit_append_only() function. A no-op until `consent_record` exists; binds
-- automatically thereafter.
DO $$
BEGIN
  IF to_regclass('public.vm_consent_record') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS consent_record_no_update ON vm_consent_record';
    EXECUTE 'CREATE TRIGGER consent_record_no_update BEFORE UPDATE ON vm_consent_record
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS consent_record_no_delete ON vm_consent_record';
    EXECUTE 'CREATE TRIGGER consent_record_no_delete BEFORE DELETE ON vm_consent_record
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END;
$$;

-- RECORDING tables (feature 008 — triggers DEFERRED to 009 by the placeholder
-- marker, now delivered).
--   "Recording": refuse DELETE always (retention NULLs storageKey via the app,
--     never deletes the row — FR-022). The integrity PROOF is immutable once set:
--       * contentHash         — never re-written to a DIFFERENT value;
--       * integrityVerifiedAt — never CLEARED back to NULL;
--       * integrityMismatch   — never RESET from true to false (cannot falsify a
--                               result to hide tampering).
--     The legitimate 008 verify flow still succeeds: it ADVANCES
--     integrityVerifiedAt and may flip integrityMismatch false→true. All other
--     column writes (status / retention / legalHold / storageKey) are allowed.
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

DROP TRIGGER IF EXISTS recording_no_integrity_change ON "vm_recording";
CREATE TRIGGER recording_no_integrity_change BEFORE UPDATE OR DELETE ON "vm_recording"
  FOR EACH ROW EXECUTE FUNCTION recording_immutable_integrity();

--   "RecordingLifecycleEvent" / "RecordingAccessEvent" — append-only: refuse ANY
--     UPDATE/DELETE (reuse audit_append_only's RAISE; a dedicated message keeps
--     the source table clear).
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

-- =============================================================================
-- Feature 010 — files & document workflow (live statements below). The SOURCE OF
-- TRUTH; pasted into the generated 20260612040000_files/migration.sql tail so
-- `prisma migrate deploy` reproduces them everywhere (Article XVI, the 009
-- precedent). APPEND-ONLY: never edit a shipped statement.
-- =============================================================================

-- "FileAccessEvent" — append-only: the file-access trail is immutable evidence
-- (FR-024/FR-025); refuse ANY UPDATE/DELETE.
CREATE OR REPLACE FUNCTION file_event_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (feature 010): % refused', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS file_access_event_no_mutation ON "FileAccessEvent";
CREATE TRIGGER file_access_event_no_mutation BEFORE UPDATE OR DELETE ON "FileAccessEvent"
  FOR EACH ROW EXECUTE FUNCTION file_event_append_only();

-- "FileVersion" — the integrity proof is immutable once set (FR-018): contentHash
-- never re-written to a DIFFERENT value once set; integrityVerifiedAt never
-- CLEARED; integrityMismatch never RESET true→false. The retention sweep
-- legitimately NULLs storageKey/sizeBytes on the ACTIVE→deleted transition
-- (FR-020/FR-022) and the verify flow advances integrityVerifiedAt + may flip
-- integrityMismatch false→true — both still succeed. A never-finalized version
-- (no contentHash) may be cleaned up (DELETE allowed).
CREATE OR REPLACE FUNCTION file_version_immutable_integrity() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."contentHash" IS NOT NULL THEN
      RAISE EXCEPTION 'FileVersion with a contentHash is append-only (feature 010): DELETE refused';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."contentHash" IS NOT NULL
     AND NEW."contentHash" IS DISTINCT FROM OLD."contentHash" THEN
    RAISE EXCEPTION 'FileVersion contentHash is immutable (feature 010): UPDATE refused';
  END IF;
  IF OLD."integrityVerifiedAt" IS NOT NULL
     AND NEW."integrityVerifiedAt" IS NULL THEN
    RAISE EXCEPTION 'FileVersion integrityVerifiedAt cannot be cleared (feature 010): UPDATE refused';
  END IF;
  IF OLD."integrityMismatch" = TRUE AND NEW."integrityMismatch" = FALSE THEN
    RAISE EXCEPTION 'FileVersion integrityMismatch cannot be reset (feature 010): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS file_version_no_integrity_change ON "FileVersion";
CREATE TRIGGER file_version_no_integrity_change BEFORE UPDATE OR DELETE ON "FileVersion"
  FOR EACH ROW EXECUTE FUNCTION file_version_immutable_integrity();

-- =============================================================================
-- Feature 013 — attendance & participation tracking (live statements below). The
-- SOURCE OF TRUTH; pasted into the generated 20260612070000_013_attendance/migration.sql
-- tail so `prisma migrate deploy` reproduces them everywhere (Article XVI, the
-- 009/010/012 precedent). APPEND-ONLY: never edit a shipped statement.
-- =============================================================================

-- "AttendanceSegment" — append-only present-interval ledger (FR-002/FR-003,
-- data-model.md "Append-only enforcement"). A segment is OPENED (endedAt NULL) then
-- CLOSED exactly once (endedAt set while OLD.endedAt IS NULL). Reject any UPDATE that
-- touches a row already CLOSED (OLD.endedAt IS NOT NULL); reject ALL DELETE. A
-- reconnect creates a NEW row (never reopens), so the ledger is strictly append-only
-- and the segment-sum is reconstructable/idempotent.
CREATE OR REPLACE FUNCTION attendance_segment_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AttendanceSegment is append-only (feature 013): DELETE refused';
  END IF;
  IF OLD."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'AttendanceSegment closed row is immutable (feature 013): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS attendance_segment_no_mutation ON "AttendanceSegment";
CREATE TRIGGER attendance_segment_no_mutation BEFORE UPDATE OR DELETE ON "AttendanceSegment"
  FOR EACH ROW EXECUTE FUNCTION attendance_segment_append_only();

-- "Certificate" — the issuance facts are immutable (FR-026, data-model.md): forbid an
-- UPDATE that changes mediaSessionId / subjectKey / verifyTokenHash / issuedAt /
-- criteriaMet, and forbid DELETE; permit ONLY the revocation column transition
-- (status -> REVOKED + revokedAt / revokedByAccountId / revokeReason). So a certificate
-- identity can never be silently re-minted, and issued-then-revoked is retained (the
-- trail shows both).
CREATE OR REPLACE FUNCTION certificate_immutable_issuance() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Certificate is append-only (feature 013): DELETE refused';
  END IF;
  IF NEW."mediaSessionId" IS DISTINCT FROM OLD."mediaSessionId"
     OR NEW."subjectKey" IS DISTINCT FROM OLD."subjectKey"
     OR NEW."verifyTokenHash" IS DISTINCT FROM OLD."verifyTokenHash"
     OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"
     OR NEW."criteriaMet" IS DISTINCT FROM OLD."criteriaMet" THEN
    RAISE EXCEPTION 'Certificate issuance facts are immutable (feature 013): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS certificate_no_issuance_change ON "vm_certificate";
CREATE TRIGGER certificate_no_issuance_change BEFORE UPDATE OR DELETE ON "vm_certificate"
  FOR EACH ROW EXECUTE FUNCTION certificate_immutable_issuance();

-- =============================================================================
-- Feature 015 — billing & subscriptions (live statements below). The SOURCE OF
-- TRUTH; pasted into the generated 20260612090000_billing/migration.sql tail so
-- `prisma migrate deploy` reproduces them everywhere (Article XVI, the
-- 009/010/012/013 precedent). APPEND-ONLY: never edit a shipped statement.
-- =============================================================================

-- "Invoice" — an ISSUED/PAID/VOID invoice is an immutable financial record
-- (FR-023, data-model.md section 5). DRAFT assembly is allowed pre-finalize; once
-- an invoice leaves DRAFT it can never be UPDATEd or DELETEd. A later commercial
-- change produces a NEW invoice; the past one is byte-stable. Mirrors the
-- audit_log / consent_record / attendance_segment append-only triggers.
CREATE OR REPLACE FUNCTION invoice_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Invoice is append-only once finalized (feature 015): DELETE refused';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" <> 'DRAFT' THEN
    RAISE EXCEPTION 'Invoice is immutable once finalized (feature 015): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS invoice_no_mutation_when_finalized ON "Invoice";
CREATE TRIGGER invoice_no_mutation_when_finalized BEFORE UPDATE OR DELETE ON "Invoice"
  FOR EACH ROW EXECUTE FUNCTION invoice_append_only();

-- =============================================================================
-- Feature 020 — Subject-Data Erasure ledger. The erasure_execution + erasure_item
-- tables are an append-only audit of WHAT was erased (PII-free); UPDATE/DELETE are
-- refused at the DB level (the audit_event/consent_record template; reuses
-- audit_append_only()). No-op until 020 has created the tables; binds thereafter.
-- =============================================================================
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

-- =============================================================================
-- Feature 021 — Data-Principal Rights Portal. The data_principal_rights_transition
-- ledger is an APPEND-ONLY record of each lifecycle transition; UPDATE/DELETE are
-- refused at the DB level (the audit_event/consent_record/erasure template; reuses
-- audit_append_only()). data_principal_rights_request is INTENTIONALLY mutable (the
-- status lifecycle RECEIVED → IDENTITY_VERIFIED → FULFILLED|REJECTED) so it gets NO
-- trigger. No-op until 021 has created the table; binds thereafter.
-- =============================================================================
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

-- =============================================================================
-- Feature 022 — Personal-Data Breach Notification ledger. The breach_notification
-- table is an APPEND-ONLY per-dispatch evidence record (compute-then-create, never
-- updated); UPDATE/DELETE are refused at the DB level (the audit_event/consent_record/
-- erasure_execution/data_principal_rights_transition template; reuses audit_append_only()).
-- breach_incident is INTENTIONALLY mutable (the status lifecycle OPEN → ASSESSED →
-- NOTIFYING → NOTIFIED → CLOSED) so it gets NO trigger. No-op until 022 has created the
-- table; binds thereafter.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.breach_notification') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS breach_notification_no_update ON breach_notification';
    EXECUTE 'CREATE TRIGGER breach_notification_no_update BEFORE UPDATE ON breach_notification
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS breach_notification_no_delete ON breach_notification';
    EXECUTE 'CREATE TRIGGER breach_notification_no_delete BEFORE DELETE ON breach_notification
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 023 — verifiable parental consent + age-gating. The
-- guardian_consent_verification ceremony is APPEND-ONLY + STATE-GUARDED: once a row
-- reaches VERIFIED it can never be reverted (status moved away from VERIFIED) and
-- verifiedAt can never be cleared; the row can never be DELETEd (the
-- recording_immutable_integrity / certificate_immutable_issuance precedent — a
-- BEFORE UPDATE/DELETE trigger that RAISEs). A PENDING ceremony may still transition
-- to VERIFIED or REJECTED. subject_age_profile is INTENTIONALLY mutable (an idempotent
-- upsert on re-declaration — the rights-request/breach-incident precedent) so it gets
-- NO trigger. No-op until 023 has created the table; binds thereafter (to_regclass guard).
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

-- =============================================================================
-- Feature 024 — GST-compliant invoicing append-only ledgers. A CreditNote (and its
-- line items) and an InvoiceIrn are byte-stable financial records once issued: a
-- post-issue commercial change produces a NEW credit note, never an edit (Article XIV,
-- the audit_event/consent_record/invoice/erasure_execution append-only precedent).
-- UPDATE/DELETE are refused at the DB level via the shared audit_append_only() function.
-- InvoiceSequence + BillingGstProfile are INTENTIONALLY MUTABLE (the gap-free counter
-- advances; the profile is re-set) → NO trigger. No-op until the tables exist; binds
-- thereafter (to_regclass guard).
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.credit_note') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS credit_note_no_update ON credit_note';
    EXECUTE 'CREATE TRIGGER credit_note_no_update BEFORE UPDATE ON credit_note
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS credit_note_no_delete ON credit_note';
    EXECUTE 'CREATE TRIGGER credit_note_no_delete BEFORE DELETE ON credit_note
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.credit_note_line_item') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS credit_note_line_item_no_update ON credit_note_line_item';
    EXECUTE 'CREATE TRIGGER credit_note_line_item_no_update BEFORE UPDATE ON credit_note_line_item
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS credit_note_line_item_no_delete ON credit_note_line_item';
    EXECUTE 'CREATE TRIGGER credit_note_line_item_no_delete BEFORE DELETE ON credit_note_line_item
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.invoice_irn') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS invoice_irn_no_update ON invoice_irn';
    EXECUTE 'CREATE TRIGGER invoice_irn_no_update BEFORE UPDATE ON invoice_irn
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS invoice_irn_no_delete ON invoice_irn';
    EXECUTE 'CREATE TRIGGER invoice_irn_no_delete BEFORE DELETE ON invoice_irn
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 026 — versioned legal agreements + Trust Center. The
-- legal_agreement_acceptance table is the APPEND-ONLY org-acceptance trail (the
-- version-pinned procurement evidence): UPDATE/DELETE are refused at the DB level
-- (the audit_event/consent_record/erasure_execution template; reuses
-- audit_append_only()). LegalAgreement (the mutable status flip on retire) and
-- LegalAgreementVersion (immutable-by-convention, but no DB trigger — a new
-- version is a new row, never an edit) are INTENTIONALLY left without a trigger.
-- No-op until 026 has created the table; binds thereafter (to_regclass guard).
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

-- =============================================================================
-- Feature 027 — in-meeting moderation controls. abuse_report (immutable abuse
-- evidence — the reportState lives in the append-only abuse_report_event trail),
-- abuse_report_event (the review-state history), and hand_raise_event (the
-- hand-raise lifecycle trail) are APPEND-ONLY: UPDATE/DELETE are refused at the DB
-- level (the audit_event/consent_record/erasure_execution template; reuses
-- audit_append_only()). hand_raise_request is INTENTIONALLY MUTABLE (the RAISED →
-- ACKNOWLEDGED|LOWERED|DISMISSED lifecycle via per-row CAS) so it gets NO trigger.
-- No-op until 027 has created the tables; binds thereafter (to_regclass guard).
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.vm_abuse_report') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS abuse_report_no_update ON vm_abuse_report';
    EXECUTE 'CREATE TRIGGER abuse_report_no_update BEFORE UPDATE ON vm_abuse_report
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS abuse_report_no_delete ON vm_abuse_report';
    EXECUTE 'CREATE TRIGGER abuse_report_no_delete BEFORE DELETE ON vm_abuse_report
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.abuse_report_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS abuse_report_event_no_update ON abuse_report_event';
    EXECUTE 'CREATE TRIGGER abuse_report_event_no_update BEFORE UPDATE ON abuse_report_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS abuse_report_event_no_delete ON abuse_report_event';
    EXECUTE 'CREATE TRIGGER abuse_report_event_no_delete BEFORE DELETE ON abuse_report_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.hand_raise_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS hand_raise_event_no_update ON hand_raise_event';
    EXECUTE 'CREATE TRIGGER hand_raise_event_no_update BEFORE UPDATE ON hand_raise_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS hand_raise_event_no_delete ON hand_raise_event';
    EXECUTE 'CREATE TRIGGER hand_raise_event_no_delete BEFORE DELETE ON hand_raise_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 028 — meeting access hardening append-only ledgers. meeting_host_grant
-- (the in-call host-authority ledger — co-host promote / host transfer) is
-- APPEND-ONLY with ONE permitted UPDATE: the exactly-once supersession stamp on a
-- currently-active row (OLD.supersededAt IS NULL → NEW.supersededAt set, every other
-- column unchanged). All other UPDATE and ALL DELETE are refused, so a grant can
-- never be silently rewritten/removed (tamper-evident, SC-003). processed_reproof
-- (the reconnect re-proof idempotency ledger) is STRICTLY append-only (reuse
-- audit_append_only). meeting_passcode + meeting_invitee are INTENTIONALLY MUTABLE
-- (the passcode rotates/revokes via UPDATE of the single row; the invitee binding
-- consumes/revokes) so they get NO trigger — the JoinLink binding compare-and-set is
-- the app-level guard. The SOURCE OF TRUTH; pasted into the generated
-- 20260620121104_028_meeting_access_hardening/migration.sql tail so
-- `prisma migrate deploy` reproduces it everywhere (Article XVI, the 009/010/013/027
-- precedent). APPEND-ONLY: never edit a shipped statement. No-op until 028 has
-- created the tables; binds thereafter (to_regclass guard).
-- =============================================================================
CREATE OR REPLACE FUNCTION meeting_host_grant_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'MeetingHostGrant is append-only (feature 028): DELETE refused';
  END IF;
  IF OLD."supersededAt" IS NOT NULL THEN
    RAISE EXCEPTION 'MeetingHostGrant supersession is exactly-once (feature 028): UPDATE of an already-superseded grant refused';
  END IF;
  IF NEW."supersededAt" IS NULL THEN
    RAISE EXCEPTION 'MeetingHostGrant is immutable except the supersession stamp (feature 028): UPDATE refused';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."meetingId" IS DISTINCT FROM OLD."meetingId"
     OR NEW."occurrenceId" IS DISTINCT FROM OLD."occurrenceId"
     OR NEW."granteeAccountId" IS DISTINCT FROM OLD."granteeAccountId"
     OR NEW."granteeGuestIdentityKey" IS DISTINCT FROM OLD."granteeGuestIdentityKey"
     OR NEW."granteeResolvedIdentityKey" IS DISTINCT FROM OLD."granteeResolvedIdentityKey"
     OR NEW."grantType" IS DISTINCT FROM OLD."grantType"
     OR NEW."grantedByAccountId" IS DISTINCT FROM OLD."grantedByAccountId"
     OR NEW."correlationId" IS DISTINCT FROM OLD."correlationId"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'MeetingHostGrant facts are immutable (feature 028): only the supersession stamp may change';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF to_regclass('public.meeting_host_grant') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS meeting_host_grant_no_mutation ON meeting_host_grant';
    EXECUTE 'CREATE TRIGGER meeting_host_grant_no_mutation BEFORE UPDATE OR DELETE ON meeting_host_grant
             FOR EACH ROW EXECUTE FUNCTION meeting_host_grant_append_only()';
  END IF;
  IF to_regclass('public.processed_reproof') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS processed_reproof_no_update ON processed_reproof';
    EXECUTE 'CREATE TRIGGER processed_reproof_no_update BEFORE UPDATE ON processed_reproof
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS processed_reproof_no_delete ON processed_reproof';
    EXECUTE 'CREATE TRIGGER processed_reproof_no_delete BEFORE DELETE ON processed_reproof
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 029 — verified party/witness identity. The identity_verification ledger
-- is APPEND-ONLY + STATE-GUARDED: once a row reaches VERIFIED it can never be reverted
-- (status moved away from VERIFIED) and verifiedAt can never be cleared; the row can
-- never be DELETEd (the guardian_verification_immutable / recording_immutable_integrity
-- precedent — a BEFORE UPDATE/DELETE trigger that RAISEs). A PENDING row may still
-- transition to VERIFIED or REJECTED (the legitimate proofing completion still works).
-- No-op until 029 has created the table; binds thereafter (to_regclass guard).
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

-- =============================================================================
-- Feature 030 — tele-law privilege & evidence. The two custody EVENT ledgers are
-- APPEND-ONLY: privilege_interval_event + sealed_session_access_event refuse ANY
-- UPDATE/DELETE (reuse audit_append_only's RAISE — the % refused message names the
-- op). NOTE: recording_privilege_interval is deliberately NOT triggered — its
-- endedAt is set ONCE on close by an app-level guarded CAS (open→closed), a
-- legitimate UPDATE that a hard no_update trigger would wrongly refuse. sealed_session
-- is likewise NOT triggered — it has a legitimate SEALED↔UNSEALED status lifecycle.
-- No-op until 030 has created the tables; binds thereafter (to_regclass guard).
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.privilege_interval_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS privilege_interval_event_no_update ON privilege_interval_event';
    EXECUTE 'CREATE TRIGGER privilege_interval_event_no_update BEFORE UPDATE ON privilege_interval_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS privilege_interval_event_no_delete ON privilege_interval_event';
    EXECUTE 'CREATE TRIGGER privilege_interval_event_no_delete BEFORE DELETE ON privilege_interval_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.sealed_session_access_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS sealed_session_access_event_no_update ON sealed_session_access_event';
    EXECUTE 'CREATE TRIGGER sealed_session_access_event_no_update BEFORE UPDATE ON sealed_session_access_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS sealed_session_access_event_no_delete ON sealed_session_access_event';
    EXECUTE 'CREATE TRIGGER sealed_session_access_event_no_delete BEFORE DELETE ON sealed_session_access_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 031 — tele-therapy crisis safety. The crisis_event ledger IS the
-- duty-to-warn responder evidence and is APPEND-ONLY: it refuses ANY UPDATE/DELETE
-- (reuse audit_append_only's RAISE — the % refused message names the op; the
-- consent_record / privilege_interval_event precedent). NOTE: patient_safety_context
-- is deliberately NOT triggered — it is MUTABLE (an idempotent upsert on capture,
-- the subject_age_profile precedent). No-op until 031 has created the table; binds
-- thereafter (to_regclass guard). These statements are pasted into the generated
-- migration 20260620141719_031_crisis_safety/migration.sql tail (Article XVI).
-- APPEND-ONLY: never edit a shipped statement.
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

-- =============================================================================
-- Feature 032 — enterprise SSO + SCIM. TWO non-declarative constraints Prisma
-- cannot express, pasted into the generated migration 20260620145941_032_sso_scim/
-- migration.sql tail (Article XVI). APPEND-ONLY: never edit a shipped statement.
--
-- (1) The GLOBAL partial unique index enforcing ONE ENABLED SsoConnection per
--     boundDomain so a JIT login resolves EXACTLY ONE connection from the email
--     domain (FR-002). A DISABLED connection releases the domain. The
--     CalendarConnection one-CONNECTED-per-(org,provider) precedent.
-- (2) The sso_login_event APPEND-ONLY trigger: it IS the per-login evidence and
--     refuses ANY UPDATE/DELETE (reuse audit_append_only's RAISE; the audit_event /
--     consent_record / crisis_event precedent). PII-free by construction (the typed
--     sso-scim-events.ts builders carry only ids / mapped role / a sha256
--     assertionDigest — never the assertion body or asserted email).
-- =============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS "SsoConnection_bound_domain_enabled_key"
  ON "SsoConnection" ("boundDomain")
  WHERE "status" = 'ENABLED';

DO $$
BEGIN
  IF to_regclass('public.sso_login_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS sso_login_event_no_update ON sso_login_event';
    EXECUTE 'CREATE TRIGGER sso_login_event_no_update BEFORE UPDATE ON sso_login_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS sso_login_event_no_delete ON sso_login_event';
    EXECUTE 'CREATE TRIGGER sso_login_event_no_delete BEFORE DELETE ON sso_login_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 033 — AI consent & transcription. The ai_transcription_event ledger IS
-- the AI-processing custody + access + retention evidence and is APPEND-ONLY: it
-- refuses ANY UPDATE/DELETE (reuse audit_append_only's RAISE — the % refused message
-- names the op; the consent_record / crisis_event / sso_login_event precedent). NOTE:
-- ai_transcription_session is deliberately NOT triggered — it is MUTABLE (status
-- PENDING→ACTIVE→FINALIZED, the retention sweeper NULLs storageKey via a guarded
-- UPDATE → DELETED_BY_RETENTION, the Recording precedent). AiSummary is likewise NOT
-- triggered — it has a legitimate PENDING→FINALIZED/BLOCKED_NO_CONSENT lifecycle.
-- PII-free by construction (the typed transcription-events.ts builders carry only ids /
-- outcome / contentHash / reason — NEVER transcript/summary text). No-op until 033 has
-- created the table; binds thereafter (to_regclass guard). These statements are pasted
-- into the generated migration 20260620153341_033_ai_transcription/migration.sql tail
-- (Article XVI). APPEND-ONLY: never edit a shipped statement.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.ai_transcription_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS ai_transcription_event_no_update ON ai_transcription_event';
    EXECUTE 'CREATE TRIGGER ai_transcription_event_no_update BEFORE UPDATE ON ai_transcription_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS ai_transcription_event_no_delete ON ai_transcription_event';
    EXECUTE 'CREATE TRIGGER ai_transcription_event_no_delete BEFORE DELETE ON ai_transcription_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 034 — public booking + client payment COLLECTION. The
-- processed_booking_webhook_event ledger is the SEPARATE, exactly-once collection-webhook
-- evidence (DISJOINT from the SaaS ProcessedWebhookEvent ledger — the two pipelines never
-- cross-map: SaaS maps by processorSubscriptionRef, booking by processorOrderRef). It is
-- APPEND-ONLY at the DB level (FR-002): it refuses ANY UPDATE/DELETE (reuse
-- audit_append_only's RAISE — the consent_record / sso_login_event / ai_transcription_event
-- precedent). The @@unique([processor, eventId]) is the exactly-once primitive; this trigger
-- makes the replay guard tamper-evident. NOTE: bookable_page / availability_slot / booking /
-- waitlist_entry / booking_payment are MUTABLE (lifecycle status transitions) and are
-- deliberately NOT triggered. PII-free by construction (the typed booking-events.ts builders
-- carry only ids / outcome / counts — NEVER card data). No-op until 034 has created the
-- table; binds thereafter (to_regclass guard). These statements are pasted into the
-- generated migration 20260620161749_034_booking_and_payments/migration.sql tail (Article
-- XVI). APPEND-ONLY: never edit a shipped statement.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.processed_booking_webhook_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS processed_booking_webhook_event_no_update ON processed_booking_webhook_event';
    EXECUTE 'CREATE TRIGGER processed_booking_webhook_event_no_update BEFORE UPDATE ON processed_booking_webhook_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS processed_booking_webhook_event_no_delete ON processed_booking_webhook_event';
    EXECUTE 'CREATE TRIGGER processed_booking_webhook_event_no_delete BEFORE DELETE ON processed_booking_webhook_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 035 — tele-therapy clinical documentation. The clinical_note_version
-- ledger (the versioned clinical-body custody: storageKey + contentHash + the PII-free
-- structuredScore + validated icd10Codes) and the clinical_access_event ledger (the
-- access/custody/retention evidence) are BOTH APPEND-ONLY (INV-1/INV-4): they refuse ANY
-- UPDATE/DELETE (reuse audit_append_only's RAISE — the consent_record / crisis_event /
-- ai_transcription_event precedent). An amendment is a NEW clinical_note_version
-- (versionSequence + 1); the original row + its encrypted blob + contentHash are RETAINED.
-- The retention sweep deletes the OBJECT-STORE BLOB + flips the MUTABLE
-- clinical_record.status; the version row (incl. contentHash) + the access ledger SURVIVE
-- (FR-009/INV-5). NOTE: clinical_record is MUTABLE (status / currentVersionId pointer /
-- retention/legal-hold) and is deliberately NOT triggered. PII-free by construction (the
-- typed clinical-events.ts builders carry only ids / subjectKey / recordType / contentHash /
-- structuredScore / reason — NEVER the clinical free-text body, the raw answers, or a patient
-- name). No-op until 035 has created the tables; binds thereafter (to_regclass guard). These
-- statements are pasted into the generated migration
-- 20260620172242_035_clinical_documentation/migration.sql tail (Article XVI). APPEND-ONLY:
-- never edit a shipped statement.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.clinical_note_version') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS clinical_note_version_no_update ON clinical_note_version';
    EXECUTE 'CREATE TRIGGER clinical_note_version_no_update BEFORE UPDATE ON clinical_note_version
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS clinical_note_version_no_delete ON clinical_note_version';
    EXECUTE 'CREATE TRIGGER clinical_note_version_no_delete BEFORE DELETE ON clinical_note_version
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.clinical_access_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS clinical_access_event_no_update ON clinical_access_event';
    EXECUTE 'CREATE TRIGGER clinical_access_event_no_update BEFORE UPDATE ON clinical_access_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS clinical_access_event_no_delete ON clinical_access_event';
    EXECUTE 'CREATE TRIGGER clinical_access_event_no_delete BEFORE DELETE ON clinical_access_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 036 — tele-law matter / case management. The matter_exhibit ledger
-- (the gap-free per-matter exhibit-introduction evidence + the snapshotted source
-- integrity hash) and the recording_certification ledger (the §65B "true & accurate
-- electronic record" certification pinned to the recording's contentHash) are BOTH
-- APPEND-ONLY (FR-003/FR-006): they refuse ANY UPDATE/DELETE (reuse audit_append_only's
-- RAISE — the % refused message names the op; the credit_note / privilege_interval_event /
-- sso_login_event precedent). An exhibit is introduced ONCE (the next gap-free number under
-- FOR UPDATE on matter.exhibitCounter, the @@unique([matterId, exhibitNumber]) race guard);
-- a recording is certified ONCE (the @@unique([recordingId]) primitive — re-certify → 409).
-- NOTE: matter / matter_sequence / matter_link are MUTABLE (status lifecycle / counter bump /
-- add-remove link) and are deliberately NOT triggered. PII-free by construction (the typed
-- matter-events.ts builders carry only ids / references / a sha256 contentHash / a gap-free
-- exhibit number — NEVER a case party's name or privileged content). No-op until 036 has
-- created the tables; binds thereafter (to_regclass guard). These statements are pasted into
-- the generated migration 20260620175858_036_matter_management/migration.sql tail (Article
-- XVI). APPEND-ONLY: never edit a shipped statement.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.matter_exhibit') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS matter_exhibit_no_update ON matter_exhibit';
    EXECUTE 'CREATE TRIGGER matter_exhibit_no_update BEFORE UPDATE ON matter_exhibit
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS matter_exhibit_no_delete ON matter_exhibit';
    EXECUTE 'CREATE TRIGGER matter_exhibit_no_delete BEFORE DELETE ON matter_exhibit
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.recording_certification') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS recording_certification_no_update ON recording_certification';
    EXECUTE 'CREATE TRIGGER recording_certification_no_update BEFORE UPDATE ON recording_certification
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS recording_certification_no_delete ON recording_certification';
    EXECUTE 'CREATE TRIGGER recording_certification_no_delete BEFORE DELETE ON recording_certification
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 037 — EDUCATION courses, cohorts & enrollment. The cohort_completion
-- ledger is the APPEND-ONLY, attendance-DERIVED, server-authoritative completion FACT (outcome
-- PASSED|FAILED + the PII-free derivation snapshot + credit/grade/expiry). It is column-level
-- immutable (the certificate_immutable_issuance() precedent, NOT strict audit_append_only): it
-- refuses ALL DELETE, and refuses any UPDATE that changes a completion FACT column (cohortId /
-- resolvedIdentityKey / outcome / derivation / creditValue / grade / finalizedAt — so a completion
-- can never be silently re-derived or reversed, FR-006). It PERMITS exactly ONE forward linkage —
-- setting certificateId from NULL to a value ONCE when a completion certificate is issued for a
-- PASSED completion (NO-CERTIFICATE-BEFORE-COMPLETION, FR-005; once set it can never change or
-- clear). Revocation lives on the linked 013 Certificate (whose issuance fact persists, FR-006).
-- NOTE: course / cohort / cohort_session / enrollment are MUTABLE (lifecycle / roster / waitlist)
-- and are deliberately NOT triggered. PII-free by construction (the typed courses-events.ts
-- builders + the row carry only ids / outcomes / counts / a credit value / a grade — NEVER a
-- learner's PII beyond a display-name label, NEVER a raw verify token). No-op until 037 has created
-- the table; binds thereafter (to_regclass guard). These statements are pasted into the generated
-- migration 20260620183234_037_courses_enrollment/migration.sql tail (Article XVI). APPEND-ONLY:
-- never edit a shipped statement.
-- =============================================================================
CREATE OR REPLACE FUNCTION cohort_completion_immutable_fact() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CohortCompletion is append-only (feature 037): DELETE refused';
  END IF;
  IF NEW."cohortId" IS DISTINCT FROM OLD."cohortId"
     OR NEW."resolvedIdentityKey" IS DISTINCT FROM OLD."resolvedIdentityKey"
     OR NEW."outcome" IS DISTINCT FROM OLD."outcome"
     OR NEW."derivation" IS DISTINCT FROM OLD."derivation"
     OR NEW."creditValue" IS DISTINCT FROM OLD."creditValue"
     OR NEW."grade" IS DISTINCT FROM OLD."grade"
     OR NEW."finalizedAt" IS DISTINCT FROM OLD."finalizedAt" THEN
    RAISE EXCEPTION 'CohortCompletion facts are immutable (feature 037): UPDATE refused';
  END IF;
  -- The certificate linkage is a ONE-TIME forward set (NULL -> value); it can never change or clear.
  IF OLD."certificateId" IS NOT NULL
     AND NEW."certificateId" IS DISTINCT FROM OLD."certificateId" THEN
    RAISE EXCEPTION 'CohortCompletion certificateId is set once (feature 037): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF to_regclass('public.cohort_completion') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS cohort_completion_no_fact_change ON cohort_completion';
    EXECUTE 'CREATE TRIGGER cohort_completion_no_fact_change BEFORE UPDATE OR DELETE ON cohort_completion
             FOR EACH ROW EXECUTE FUNCTION cohort_completion_immutable_fact()';
  END IF;
END $$;

-- =============================================================================
-- Feature 038 — in-session engagement. poll_vote (one immutable vote per identity
-- per poll — the one-vote ledger) and qa_upvote (one immutable upvote per identity
-- per question — the upvote ledger) are APPEND-ONLY: UPDATE/DELETE are refused at the
-- DB level (the audit_event / hand_raise_event / abuse_report_event template; reuses
-- audit_append_only()). poll, poll_option, qa_question, and reaction_window are
-- INTENTIONALLY MUTABLE (the poll/Q&A lifecycle via per-row CAS; the reaction_window
-- count via an atomic increment) so they get NO trigger — the @@unique one-per-identity
-- constraints + the app-level CAS are the guards. The SOURCE OF TRUTH; pasted into the
-- generated 20260620191322_038_engagement/migration.sql tail so `prisma migrate deploy`
-- reproduces it everywhere (Article XVI, the 009/010/013/027 precedent). APPEND-ONLY:
-- never edit a shipped statement. No-op until 038 has created the tables; binds
-- thereafter (to_regclass guard).
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.poll_vote') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS poll_vote_no_update ON poll_vote';
    EXECUTE 'CREATE TRIGGER poll_vote_no_update BEFORE UPDATE ON poll_vote
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS poll_vote_no_delete ON poll_vote';
    EXECUTE 'CREATE TRIGGER poll_vote_no_delete BEFORE DELETE ON poll_vote
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.qa_upvote') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS qa_upvote_no_update ON qa_upvote';
    EXECUTE 'CREATE TRIGGER qa_upvote_no_update BEFORE UPDATE ON qa_upvote
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS qa_upvote_no_delete ON qa_upvote';
    EXECUTE 'CREATE TRIGGER qa_upvote_no_delete BEFORE DELETE ON qa_upvote
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 039 — vertical interop exports + data import. interop_import_row (the
-- PII-minimized per-row import-outcome ledger — one row sha256 ref + a PII-free
-- outcome/errorCode + a created reference id) is APPEND-ONLY: UPDATE/DELETE are
-- refused at the DB level (the audit_event / poll_vote / qa_upvote template; reuses
-- audit_append_only()). interop_export_job and interop_import_job are INTENTIONALLY
-- MUTABLE (the PENDING → COMPLETED|FAILED / PENDING → DRY_RUN|APPLIED|FAILED
-- lifecycle is a per-job state machine) so they get NO trigger — the
-- @@unique([organizationId, sourceSha256, dryRun]) natural key + the app-level
-- idempotent get-or-create are the guards (FR-008/FR-012). The SOURCE OF TRUTH;
-- pasted into the generated 20260620195257_039_interop_and_import/migration.sql tail
-- so `prisma migrate deploy` reproduces it everywhere (Article XVI, the
-- 009/013/027/038 precedent). APPEND-ONLY: never edit a shipped statement. No-op
-- until 039 has created the table; binds thereafter (to_regclass guard).
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.interop_import_row') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS interop_import_row_no_update ON interop_import_row';
    EXECUTE 'CREATE TRIGGER interop_import_row_no_update BEFORE UPDATE ON interop_import_row
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS interop_import_row_no_delete ON interop_import_row';
    EXECUTE 'CREATE TRIGGER interop_import_row_no_delete BEFORE DELETE ON interop_import_row
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- =============================================================================
-- Feature 040 — monetization depth (multi-currency + usage metering + COGS +
-- dunning + coupons). metered_usage (the APPEND-ONLY per-(org, meter, period,
-- sourceRef) usage counter — the metering sweep upserts on the idempotency
-- @@unique, P2002 → no-op, so a re-run NEVER double-counts; a correction is a NEW
-- period row) and coupon_redemption (the APPEND-ONLY per-(org, coupon) redemption
-- evidence — double-redeem → P2002 → 409) are APPEND-ONLY: UPDATE/DELETE are
-- refused at the DB level (the audit_event / poll_vote / interop_import_row
-- template, reusing audit_append_only()). cogs_daily_fact (the DERIVED read-model
-- the @Cron refresh recomputes on the same key — the 018 AnalyticsDailyFact
-- precedent), dunning_schedule (the MUTABLE attempt-counter/status state machine),
-- and coupon + cost_rate (the MUTABLE platform-level catalogs) are INTENTIONALLY
-- left without a trigger. The SOURCE OF TRUTH; pasted into the generated
-- 20260620203655_040_money_metering/migration.sql tail so `prisma migrate deploy`
-- reproduces it everywhere (Article XVI, the 009/013/038/039 precedent).
-- APPEND-ONLY: never edit a shipped statement. No-op until 040 has created the
-- table; binds thereafter (to_regclass guard).
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.metered_usage') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS metered_usage_no_update ON metered_usage';
    EXECUTE 'CREATE TRIGGER metered_usage_no_update BEFORE UPDATE ON metered_usage
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS metered_usage_no_delete ON metered_usage';
    EXECUTE 'CREATE TRIGGER metered_usage_no_delete BEFORE DELETE ON metered_usage
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.vm_coupon_redemption') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS coupon_redemption_no_update ON vm_coupon_redemption';
    EXECUTE 'CREATE TRIGGER coupon_redemption_no_update BEFORE UPDATE ON vm_coupon_redemption
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS coupon_redemption_no_delete ON vm_coupon_redemption';
    EXECUTE 'CREATE TRIGGER coupon_redemption_no_delete BEFORE DELETE ON vm_coupon_redemption
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- ===== VideoMeet identity + lobby partial-unique constraints (M2) =====
-- From conferencing-db identity_constraints.sql + lobby_constraints.sql; Invitation→vm_invitation
-- (collider). Membership / LobbyArrival are VM-only tables (no rename). IF NOT EXISTS for db:extra re-run.
CREATE UNIQUE INDEX IF NOT EXISTS "membership_one_active_per_account"
  ON "Membership"("accountId") WHERE "status" = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS "vm_invitation_one_pending_per_email_org"
  ON "vm_invitation"("organizationId", "email") WHERE "status" = 'PENDING';

CREATE UNIQUE INDEX IF NOT EXISTS "lobby_arrival_one_live_per_identity"
  ON "LobbyArrival" ("meetingId", "resolvedIdentityKey")
  WHERE "state" IN ('WAITING', 'ADMITTED');
