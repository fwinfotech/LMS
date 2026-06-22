-- ============================================================================================
-- NovaFlow graph store — non-declarative schema (consolidation NF-M7), applied AFTER `prisma db push`
-- materializes the `novaflow`-schema tables. Schema-qualified to `novaflow`; fully idempotent.
--
-- This is the raw-SQL half of the hybrid: Prisma owns the table/column/PK/simple-index declarations
-- (schema.prisma, @@schema("novaflow")); THIS file owns everything Prisma's schema language cannot
-- express and which NovaFlow's graph/CRDT/search/collab hot paths depend on:
--   • the append-only triggers on crdt_ops / audit_log / usage_records (tamper-evidence, Art. V)
--   • the title_tsv GENERATED column + its GIN (full-text search, 044)
--   • the GIN on nodes.properties (jsonb property queries / NovaQL)
--   • all partial + functional/expression indexes (soft-delete-aware, natural-key, reverse-traversal)
--   • the shares.kind CHECK
-- Ported verbatim from @repo/novaflow-database migrations.ts; only the table refs are schema-qualified.
-- NOTE: must be applied as `db push` THEN this file (pnpm db:setup), like Lumen's append_only.sql.
-- ============================================================================================

-- ---- Append-only tamper-evidence (Art. V): block UPDATE/DELETE on the op log, audit log, usage ----
CREATE OR REPLACE FUNCTION novaflow.novaflow_block_mutation() RETURNS trigger AS $fn$
BEGIN
  RAISE EXCEPTION 'append-only: % on % is not permitted', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$fn$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS crdt_ops_append_only ON novaflow.crdt_ops;
CREATE TRIGGER crdt_ops_append_only
  BEFORE UPDATE OR DELETE ON novaflow.crdt_ops
  FOR EACH ROW EXECUTE FUNCTION novaflow.novaflow_block_mutation();

DROP TRIGGER IF EXISTS audit_log_append_only ON novaflow.audit_log;
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON novaflow.audit_log
  FOR EACH ROW EXECUTE FUNCTION novaflow.novaflow_block_mutation();

DROP TRIGGER IF EXISTS usage_records_append_only ON novaflow.usage_records;
CREATE TRIGGER usage_records_append_only
  BEFORE UPDATE OR DELETE ON novaflow.usage_records
  FOR EACH ROW EXECUTE FUNCTION novaflow.novaflow_block_mutation();

-- ---- nodes.title_tsv GENERATED column (Prisma created a plain tsvector col; convert to generated) ----
-- Drop + re-add as GENERATED (a plain column cannot be altered into a generated one). The Prisma model
-- declares it as Unsupported("tsvector") so a subsequent `db push` sees the column and does NOT drop it.
ALTER TABLE novaflow.nodes DROP COLUMN IF EXISTS title_tsv;
ALTER TABLE novaflow.nodes
  ADD COLUMN title_tsv tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', lower(coalesce(properties->>'title', '')))) STORED;

-- ---- GIN + partial + functional indexes (Prisma cannot express WHERE / expression / GIN-on-generated) ----
CREATE INDEX IF NOT EXISTS nodes_properties_gin ON novaflow.nodes USING gin (properties);
CREATE INDEX IF NOT EXISTS nodes_live_idx ON novaflow.nodes (workspace_id, type) WHERE deleted IS NULL;
CREATE INDEX IF NOT EXISTS nodes_title_tsv_gin ON novaflow.nodes USING gin (title_tsv) WHERE deleted IS NULL;
CREATE INDEX IF NOT EXISTS nodes_title_lower_idx ON novaflow.nodes (lower(properties->>'title')) WHERE deleted IS NULL;
CREATE INDEX IF NOT EXISTS nodes_pending_attachments_idx
  ON novaflow.nodes (workspace_id, created)
  WHERE type = 'attachment' AND properties->>'status' = 'pending' AND deleted IS NULL;
CREATE INDEX IF NOT EXISTS notifications_due_poll_idx
  ON novaflow.nodes (workspace_id, (properties->>'scheduledFor'))
  WHERE type = 'notification' AND deleted IS NULL AND properties->>'status' = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_key ON novaflow.accounts (lower(email)) WHERE deleted IS NULL;

CREATE INDEX IF NOT EXISTS edges_out_idx ON novaflow.edges (workspace_id, from_id, type) WHERE deleted IS NULL;
CREATE INDEX IF NOT EXISTS edges_in_idx  ON novaflow.edges (workspace_id, to_id, type)  WHERE deleted IS NULL;
CREATE INDEX IF NOT EXISTS edges_granted_access_in_idx
  ON novaflow.edges (workspace_id, to_id)
  WHERE type = 'granted_access' AND deleted IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS edges_shared_with_natural_key
  ON novaflow.edges (workspace_id, from_id, (properties->>'recipient'))
  WHERE type = 'shared_with' AND deleted IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS edges_reacted_to_natural_key
  ON novaflow.edges (workspace_id, to_id, (properties->>'actor'), (properties->>'emoji'))
  WHERE type = 'reacted_to' AND deleted IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS edges_subscribed_to_natural_key
  ON novaflow.edges (workspace_id, to_id, (properties->>'actor'))
  WHERE type = 'subscribed_to' AND deleted IS NULL;
CREATE INDEX IF NOT EXISTS edges_mentions_recipient_idx
  ON novaflow.edges (workspace_id, (properties->>'recipient'))
  WHERE type = 'mentions' AND deleted IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS conflict_cards_open_key
  ON novaflow.conflict_cards (workspace_id, node_id, field) WHERE status = 'open';

CREATE INDEX IF NOT EXISTS view_shares_view_idx
  ON novaflow.view_shares (workspace_id, view_id) WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS notification_outbox_undelivered_idx
  ON novaflow.notification_outbox (workspace_id, created) WHERE delivered_at IS NULL;

CREATE INDEX IF NOT EXISTS webhook_deliveries_due_idx
  ON novaflow.webhook_deliveries (status, next_retry) WHERE status = 'pending';

-- ---- shares.kind CHECK (Prisma cannot express CHECK constraints) ----
ALTER TABLE novaflow.shares DROP CONSTRAINT IF EXISTS shares_kind_check;
ALTER TABLE novaflow.shares
  ADD CONSTRAINT shares_kind_check CHECK (kind IN ('public_read', 'guest', 'intake', 'embed'));
