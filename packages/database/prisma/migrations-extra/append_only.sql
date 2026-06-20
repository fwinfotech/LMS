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
