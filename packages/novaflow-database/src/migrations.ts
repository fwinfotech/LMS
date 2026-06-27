/**
 * Inline SQL migrations (source of truth for the authoritative graph store, PRD §5.2).
 *
 * Inlined as TS string constants rather than read from `.sql` files so the package is
 * bundle-safe (no `import.meta.url` / fs path fragility between `src` and `dist`). The
 * runner ({@link ./migrate}) applies any not-yet-recorded migration in order, in a tx.
 */
export interface Migration {
  readonly name: string;
  readonly sql: string;
}

const INIT = `
-- Tenant root. Every graph row carries workspace_id (Art. II multi-tenancy).
CREATE TABLE IF NOT EXISTS workspaces (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  properties  jsonb NOT NULL DEFAULT '{}'::jsonb,
  created     timestamptz NOT NULL DEFAULT now(),
  updated     timestamptz NOT NULL DEFAULT now(),
  deleted     timestamptz
);

-- Global identities; a person may belong to many workspaces.
CREATE TABLE IF NOT EXISTS accounts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  display_name  text NOT NULL DEFAULT '',
  created       timestamptz NOT NULL DEFAULT now(),
  updated       timestamptz NOT NULL DEFAULT now(),
  deleted       timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_key ON accounts (lower(email)) WHERE deleted IS NULL;

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  account_id    uuid NOT NULL REFERENCES accounts(id),
  role          text NOT NULL DEFAULT 'member',
  created       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, account_id)
);

-- Graph nodes (PRD §5.1). properties is JSON-schema validated per type in the app layer.
CREATE TABLE IF NOT EXISTS nodes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  type         text NOT NULL,
  properties   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created      timestamptz NOT NULL DEFAULT now(),
  updated      timestamptz NOT NULL DEFAULT now(),
  deleted      timestamptz
);
CREATE INDEX IF NOT EXISTS nodes_workspace_type_idx ON nodes (workspace_id, type);
CREATE INDEX IF NOT EXISTS nodes_properties_gin ON nodes USING gin (properties);
CREATE INDEX IF NOT EXISTS nodes_live_idx ON nodes (workspace_id, type) WHERE deleted IS NULL;

-- Graph edges with bidirectional adjacency indexes (PRD §5.2: traversable from both ends).
CREATE TABLE IF NOT EXISTS edges (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  from_id      uuid NOT NULL REFERENCES nodes(id),
  to_id        uuid NOT NULL REFERENCES nodes(id),
  type         text NOT NULL,
  properties   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created      timestamptz NOT NULL DEFAULT now(),
  deleted      timestamptz
);
CREATE INDEX IF NOT EXISTS edges_out_idx ON edges (workspace_id, from_id, type) WHERE deleted IS NULL;
CREATE INDEX IF NOT EXISTS edges_in_idx  ON edges (workspace_id, to_id, type)  WHERE deleted IS NULL;

-- Append-only CRDT op log: source of truth for collaborative content and time-travel (§5.2, §7).
CREATE TABLE IF NOT EXISTS crdt_ops (
  server_seq   bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  doc_id       uuid NOT NULL,
  op           bytea NOT NULL,
  lamport      bigint NOT NULL,
  client_id    text NOT NULL,
  created      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crdt_ops_doc_idx ON crdt_ops (doc_id, server_seq);
CREATE INDEX IF NOT EXISTS crdt_ops_ws_idx  ON crdt_ops (workspace_id, doc_id, server_seq);

-- Periodic compacted state for fast load + GC anchor (§5.2).
CREATE TABLE IF NOT EXISTS crdt_snapshots (
  doc_id   uuid NOT NULL,
  version  bigint NOT NULL,
  state    bytea NOT NULL,
  created  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doc_id, version)
);

-- Append-only, hash-chained audit log (§11). Chain logic added in 019; columns present now.
CREATE TABLE IF NOT EXISTS audit_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq          bigserial UNIQUE,
  workspace_id uuid NOT NULL,
  actor_id     uuid,
  action       text NOT NULL,
  target       text,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash    text,
  hash         text NOT NULL,
  ip           text,
  created      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_ws_idx ON audit_log (workspace_id, seq);
`;

const APPEND_ONLY = `
-- Tamper-evidence (Art. V): block UPDATE/DELETE on the op log and audit log.
-- TRUNCATE is row-trigger-exempt, so the test harness can still reset.
CREATE OR REPLACE FUNCTION novaflow_block_mutation() RETURNS trigger AS $fn$
BEGIN
  RAISE EXCEPTION 'append-only: % on % is not permitted', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$fn$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS crdt_ops_append_only ON crdt_ops;
CREATE TRIGGER crdt_ops_append_only
  BEFORE UPDATE OR DELETE ON crdt_ops
  FOR EACH ROW EXECUTE FUNCTION novaflow_block_mutation();

DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION novaflow_block_mutation();
`;

const IDEMPOTENCY = `
-- Exactly-once for unsafe writes (Art. VI). A claim row is inserted before the handler runs
-- (status 0 = in-flight); finalized to the response on success. Not append-only (mutable).
CREATE TABLE IF NOT EXISTS idempotency_keys (
  workspace_id text NOT NULL,
  key          text NOT NULL,
  status       int NOT NULL DEFAULT 0,
  response     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, key)
);
`;

const AUTH = `
-- Real auth (041): credential digest on accounts + durable sessions. Additive only — no reshape
-- of existing tables. The digest is a non-reversible KDF output (Art. III/§11); plaintext secrets
-- never touch the database. API keys and invitations are modeled as graph nodes (Art. I), so they
-- need no table here.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS credential_digest text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS credential_updated timestamptz;

-- Durable, opaque session store (constitution: durable state is durable). Only the token DIGEST is
-- stored; verification is constant-time over the digest. Sessions expire and can be revoked.
CREATE TABLE IF NOT EXISTS sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id),
  token_digest  text NOT NULL,
  expires       timestamptz NOT NULL,
  revoked       boolean NOT NULL DEFAULT false,
  created       timestamptz NOT NULL DEFAULT now(),
  last_seen     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_token_digest_idx ON sessions (token_digest);
CREATE INDEX IF NOT EXISTS sessions_account_idx ON sessions (account_id);

-- Durable brute-force counter for sign-in + API-key presentation (FR-008). Windowed per subject;
-- mutable (not append-only) so the window can roll over.
CREATE TABLE IF NOT EXISTS auth_attempts (
  subject       text NOT NULL,
  window_start  timestamptz NOT NULL,
  attempts      int NOT NULL DEFAULT 0,
  PRIMARY KEY (subject)
);
`;

const NODE_TITLE_SEARCH = `
-- Search & discovery (044): a maintained full-text index over node titles for the Postgres SearchPort
-- adapter. Titles live in properties->>'title' (no dedicated column), so the tsvector is a GENERATED
-- column derived from it: Postgres recomputes it automatically on every INSERT/UPDATE, so the index
-- stays consistent across node create / update / soft-delete with no trigger to maintain (FR-024).
--
-- The 'simple' text-search config does no stemming or stop-word removal, so a title fragment matches
-- as a word/prefix rather than being mangled by an English stemmer. lower(...) makes matching
-- case-insensitive (FR-011); the value is coalesced so titleless nodes get an empty (never NULL)
-- vector and are simply excluded from matches rather than breaking the expression (Edge Cases).
-- The expression is IMMUTABLE (to_tsvector with a constant regconfig + lower + coalesce), which a
-- GENERATED column requires.
ALTER TABLE nodes
  ADD COLUMN IF NOT EXISTS title_tsv tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', lower(coalesce(properties->>'title', '')))) STORED;

-- GIN over the generated vector backs the @@ match. Partial on deleted IS NULL so soft-deleted nodes
-- are never indexed and the live-node search stays small (FR-007), complementing nodes_live_idx.
CREATE INDEX IF NOT EXISTS nodes_title_tsv_gin
  ON nodes USING gin (title_tsv) WHERE deleted IS NULL;

-- A trigram-friendly lowered-title expression index for the substring/prefix ILIKE fallback the
-- adapter uses alongside the tsvector match. (btree on the lowered title supports prefix ILIKE.)
CREATE INDEX IF NOT EXISTS nodes_title_lower_idx
  ON nodes (lower(properties->>'title')) WHERE deleted IS NULL;
`;

const PRESENCE_CONFLICT = `
-- Realtime-lite (052). Two operational tables for the durable conflict inbox and lightweight
-- presence. BOTH are deliberately mutable (resolve flips a card's status, a heartbeat upserts a
-- presence row, the sweep deletes expired rows) so neither is covered by the append-only trigger:
-- the accountability/history record lives in the append-only audit_log (a conflict.resolved entry),
-- not here (Art. V).

-- Durable conflict cards (FR-001). Survives a server restart; backs GET /v1/conflicts + resolve.
-- candidates/resolution are jsonb (reusing the @repo/conflicts ConflictCard shape verbatim).
CREATE TABLE IF NOT EXISTS conflict_cards (
  id           uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  node_id      uuid NOT NULL,
  field        text NOT NULL,
  candidates   jsonb NOT NULL,
  owner        text NOT NULL,
  status       text NOT NULL,
  created      timestamptz NOT NULL DEFAULT now(),
  resolution   jsonb
);
-- "at most one OPEN card per (workspace, node, field)" (FR-006/INV-CONFLICT-DEDUP), enforced by the
-- DB even under concurrent detect. Resolved cards are exempt so the same node+field can re-open later.
CREATE UNIQUE INDEX IF NOT EXISTS conflict_cards_open_key
  ON conflict_cards (workspace_id, node_id, field) WHERE status = 'open';
-- Backs the status-filtered, workspace-scoped inbox listing without scanning other workspaces (FR-003).
CREATE INDEX IF NOT EXISTS conflict_cards_ws_status_idx
  ON conflict_cards (workspace_id, status, created);

-- Ephemeral presence (FR-011..FR-019). A dedicated table — NOT the edges table — so a 'viewing'
-- presence can never enter a dependency/impact/time-travel traversal by construction
-- (INV-PRESENCE-NOT-IN-GRAPH). The composite PK makes a repeated heartbeat an UPSERT that refreshes
-- last_seen in place (FR-015), so one member viewing one node yields exactly one row.
CREATE TABLE IF NOT EXISTS presence (
  workspace_id uuid NOT NULL,
  node_id      uuid NOT NULL,
  account_id   uuid NOT NULL,
  last_seen    timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, node_id, account_id)
);
-- Backs the per-node viewer query + the expiry-bounded sweep (FR-015/FR-019).
CREATE INDEX IF NOT EXISTS presence_node_last_seen_idx
  ON presence (node_id, last_seen);
`;

const AUDIT_FILTER_INDEX = `
-- 042: filtered audit reads (GET /v1/audit?actor=&action=). The base (workspace_id, seq) index already
-- serves chain reads + the seq cursor; this composite keeps actor/action-filtered reads (FR-010) on an
-- index rather than a per-workspace scan. Append-only, additive — no data change.
CREATE INDEX IF NOT EXISTS audit_log_ws_action_actor_idx
  ON audit_log (workspace_id, action, actor_id, seq);
`;

const AUDIT_ACTOR_TEXT = `
-- 042: widen audit_log.actor_id from uuid to text. The ledger is now wired into every mutating handler
-- (FR-001) and records the server-resolved principal id (FR-004), which is NOT always a uuid — the
-- dev-header principal stand-in and API-key node ids are stored as-is. A uuid column 500s on those;
-- text stores any principal id and stays nullable for system actions. Existing uuid values cast to
-- text losslessly (the index above is rebuilt on the new type), so this is additive — no data lost and
-- chain hashes (computed over the string value) are unaffected.
ALTER TABLE audit_log ALTER COLUMN actor_id TYPE text USING actor_id::text;
`;

const NODE_CREATED_BY_AND_GRANTS = `
-- 056 fine-grained authorization. Additive only; the append-only triggers (0002) are untouched.
--
-- created_by records the principal that created each node (FR-001/FR-002), the input to the
-- ownership-aware modify/delete check that closes the created_by hole. It is TEXT (not uuid REFERENCES
-- accounts) for the same reason audit_log.actor_id was widened to text (0008): the server-resolved
-- principal id is NOT always a uuid — the dev-header stand-in and API-key node ids are stored as-is.
-- A uuid column would 500 on those; text stores any principal id and stays nullable so pre-existing
-- rows (and system-created nodes) are null and treated as workspace-administered by the backfill default.
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS created_by text;

-- Partial index backing the inbound grant traversal (effective-permission engine, FR-015): grants are
-- ordinary edges of type 'granted_access', walked inbound to a target. This complements edges_in_idx
-- but is grant-specific and excludes soft-deleted (revoked) grants so the live walk stays small.
CREATE INDEX IF NOT EXISTS edges_granted_access_in_idx
  ON edges (workspace_id, to_id)
  WHERE type = 'granted_access' AND deleted IS NULL;
`;

const ATTACHMENTS = `
-- 058 files & attachments. Additive only; reuses nodes/edges/audit_log/idempotency_keys for all
-- attachment metadata, links, and history (Art. I/II/V/VI). No bytea file storage — bytes live in
-- object storage behind the StoragePort, reached only via signed URLs (FR-002).

-- Partial index backing the reaper (FR-017): abandoned 'pending' attachments (presigned but never
-- finalized past the upload TTL) are swept by a durable scan over THIS index, so it stays cheap and
-- only matches pending attachment nodes (never ready/removed). Ordered by created so the reaper picks
-- the oldest first.
CREATE INDEX IF NOT EXISTS nodes_pending_attachments_idx
  ON nodes (workspace_id, created)
  WHERE type = 'attachment' AND properties->>'status' = 'pending' AND deleted IS NULL;

-- Per-workspace storage configuration (FR-018): bucket/prefix and optional overrides. The runtime
-- credentials/endpoint always come from server env (never the DB or client); this table only records
-- the per-workspace bucket/prefix binding so different tenants can route to different buckets without a
-- code change. PK on workspace_id = at most one config row per workspace.
CREATE TABLE IF NOT EXISTS storage_config (
  workspace_id     uuid NOT NULL,
  bucket           text NOT NULL,
  prefix           text NOT NULL,
  endpoint         text,
  region           text,
  max_file_size    bigint,
  PRIMARY KEY (workspace_id)
);
`;

const VIEW_SHARES = `
-- 045 views: saved views are first-class \`View\` nodes (no new node store). Two additive primitives:
--
-- 1) view_shares — a durable token table for READ-ONLY link shares (FR-023). A token is an opaque
--    secret distinct from a logged-in principal; revocation flips revoked_at so a revoked link denies
--    access on the next open (FR-027). Workspace-scoped like every row (Art. II). Not append-only.
CREATE TABLE IF NOT EXISTS view_shares (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  view_id       uuid NOT NULL REFERENCES nodes(id),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  token         text NOT NULL,
  created_by    text,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- A token resolves to exactly one live share row (FR-024 resolution lookup is by token).
CREATE UNIQUE INDEX IF NOT EXISTS view_shares_token_key ON view_shares (token);
CREATE INDEX IF NOT EXISTS view_shares_view_idx ON view_shares (workspace_id, view_id) WHERE revoked_at IS NULL;

-- 2) A natural-key unique index on live \`shared_with\` edges so a member-share carries the natural key
--    (view_id, recipient): re-sharing the same view with the same recipient is idempotent (Art. VI),
--    producing exactly one live edge. The recipient is an ACCOUNT id (text, not a node) carried in the
--    edge properties — accounts are not nodes — while \`to_id\` points back at the View (self-edge) to
--    satisfy the nodes FK. The unique key is therefore (workspace, view, recipient-from-properties),
--    partial on the edge type + live rows so other edge types and revoked (soft-deleted) shares are
--    unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS edges_shared_with_natural_key
  ON edges (workspace_id, from_id, (properties->>'recipient'))
  WHERE type = 'shared_with' AND deleted IS NULL;
`;

const COLLABORATION = `
-- 050 collaboration: comments, @mentions, reactions, followers. Additive only — every collaboration
-- artifact reuses nodes/edges/crdt_ops/audit_log/idempotency_keys (Art. I). The only new schema is a
-- handful of indexes enforcing natural-key idempotency + a fast reverse traversal, plus a durable
-- notification outbox. The append-only triggers (0002) are untouched.

-- Reaction natural key (FR-020, Art. VI): at most one LIVE reaction per (workspace, reactor, target,
-- emoji). A retried add collapses to one edge; an observed-remove tombstones (deleted set) so the same
-- member can re-react later (OR-set add-wins). The reactor is an ACCOUNT id (accounts are not nodes), so
-- it lives in edge properties ('actor') and the edge is a self-edge (from_id = to_id = the target) to
-- satisfy the nodes FK — the same pattern as 0011 shared_with. The natural key is therefore
-- (workspace, target, actor, emoji), partial on the edge type + live rows.
CREATE UNIQUE INDEX IF NOT EXISTS edges_reacted_to_natural_key
  ON edges (workspace_id, to_id, (properties->>'actor'), (properties->>'emoji'))
  WHERE type = 'reacted_to' AND deleted IS NULL;

-- Subscription natural key (FR-014, Art. VI): at most one LIVE follow per (workspace, follower, node).
-- The follower is an ACCOUNT id carried in properties ('actor'); the edge is a self-edge on the node.
-- Re-following is idempotent; unfollow tombstones, so a rapid unfollow/re-follow converges to a single
-- live edge with no notification storm.
CREATE UNIQUE INDEX IF NOT EXISTS edges_subscribed_to_natural_key
  ON edges (workspace_id, to_id, (properties->>'actor'))
  WHERE type = 'subscribed_to' AND deleted IS NULL;

-- Mentions reverse-traversal index (SC-003): "everything I'm mentioned in" finds live mentions edges
-- whose recipient is the requester. The mentioned member is an ACCOUNT id (accounts are not nodes), so
-- it lives in edge properties ('recipient') and the edge is a self-edge on the Comment (from_id = to_id
-- = the comment) to satisfy the nodes FK — the same pattern as 0011 shared_with. The inbox reverse
-- query is therefore keyed on (workspace, recipient-from-properties); the index keeps it tight even on
-- a 100k-comment workspace. Partial on live rows + the type.
CREATE INDEX IF NOT EXISTS edges_mentions_recipient_idx
  ON edges (workspace_id, (properties->>'recipient'))
  WHERE type = 'mentions' AND deleted IS NULL;

-- Durable notification outbox (FR-008, constitution durable-state requirement). Mention/follow activity
-- enqueues events HERE; the Epic 051 engine drains them. NOT append-only (a drainer marks rows
-- delivered), so it is deliberately not covered by the append-only trigger; the accountability record
-- lives in audit_log. A dedup_key makes enqueue idempotent under retry (Art. VI): the same logical event
-- (e.g. mention of B on comment C) inserts exactly once. Guarded by IF NOT EXISTS so it coexists with a
-- 051-owned queue if that lands first.
CREATE TABLE IF NOT EXISTS notification_outbox (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL,
  recipient_id  text NOT NULL,
  actor_id      text,
  target_id     text NOT NULL,
  reason        text NOT NULL,
  dedup_key     text NOT NULL,
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  delivered_at  timestamptz,
  created       timestamptz NOT NULL DEFAULT now()
);
-- Exactly-once enqueue per logical event (FR-008, SC-002): the dedup_key is unique per workspace, so a
-- retried mention/follow event collapses to one row.
CREATE UNIQUE INDEX IF NOT EXISTS notification_outbox_dedup_key
  ON notification_outbox (workspace_id, dedup_key);
-- Backs the drainer's "undelivered, oldest first" scan, workspace-scoped.
CREATE INDEX IF NOT EXISTS notification_outbox_undelivered_idx
  ON notification_outbox (workspace_id, created) WHERE delivered_at IS NULL;

-- Durable per-principal rate-limit counter (FR-027, SC-009). A windowed counter so a single actor
-- cannot flood the notification engine through the collaborative write surfaces. Mutable (the window
-- rolls over), shared across instances (Postgres-backed, swappable for Redis later). Mirrors the
-- auth_attempts shape (0004).
CREATE TABLE IF NOT EXISTS collab_rate_limits (
  subject       text NOT NULL,
  surface       text NOT NULL,
  window_start  timestamptz NOT NULL,
  count         int NOT NULL DEFAULT 0,
  PRIMARY KEY (subject, surface)
);
`;

const MONETIZATION = `
-- 060 monetization & ecosystem. Additive only. Plans, subscriptions, webhook endpoints, connectors,
-- marketplace packages, and connector-produced objects are graph \`nodes\` (Art. I). The only new
-- schema is a small set of durable ledgers/queues/dedup tables that are not themselves graph entities.

-- T006: exactly-once application of billing provider events (Art. VI). A provider event id is unique
-- per provider, so a replayed Stripe webhook applies once. Workspace-scoped for tenant attribution.
-- Not append-only (no UPDATE/DELETE happens, but TRUNCATE must work for the test reset).
CREATE TABLE IF NOT EXISTS provider_events (
  provider          text NOT NULL,
  provider_event_id text NOT NULL,
  workspace_id      uuid NOT NULL REFERENCES workspaces(id),
  applied_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_event_id)
);
CREATE INDEX IF NOT EXISTS provider_events_ws_idx ON provider_events (workspace_id);

-- T007: append-only billable usage (Art. V, FR-016/017/018). Each row is one billable event,
-- attributed to a workspace + billing period, idempotent on (workspace_id, idempotency_key) so a
-- retried report increments the period total by exactly one (SC-005). UPDATE/DELETE are blocked by
-- the shared append-only trigger; corrections are NEW compensating rows, never overwrites (SC-006).
CREATE TABLE IF NOT EXISTS usage_records (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id),
  metric          text NOT NULL,
  quantity        bigint NOT NULL DEFAULT 1,
  period          text NOT NULL,
  idempotency_key text NOT NULL,
  source          text NOT NULL DEFAULT '',
  created         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS usage_records_idem_key
  ON usage_records (workspace_id, idempotency_key);
CREATE INDEX IF NOT EXISTS usage_records_period_idx
  ON usage_records (workspace_id, period, metric);

DROP TRIGGER IF EXISTS usage_records_append_only ON usage_records;
CREATE TRIGGER usage_records_append_only
  BEFORE UPDATE OR DELETE ON usage_records
  FOR EACH ROW EXECUTE FUNCTION novaflow_block_mutation();

-- T008: durable outbound-webhook delivery queue (FR-028). One row per attempt to deliver one logical
-- event to one endpoint. The unique (endpoint_id, logical_event_id) gives exactly-once-per-logical-
-- event on system retries (SC-008): a re-enqueue of the same logical event for the same endpoint
-- collapses to one row. Mutable (status/attempt/next_retry roll forward) so NOT append-only. The
-- partial index on (status, next_retry) backs the dispatcher's "due, pending" scan.
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid NOT NULL REFERENCES workspaces(id),
  endpoint_id      uuid NOT NULL,
  logical_event_id text NOT NULL,
  idempotency_key  text NOT NULL,
  attempt          int NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'pending',
  response_code    int,
  next_retry       timestamptz,
  created          timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS webhook_deliveries_logical_key
  ON webhook_deliveries (endpoint_id, logical_event_id);
CREATE INDEX IF NOT EXISTS webhook_deliveries_due_idx
  ON webhook_deliveries (status, next_retry) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS webhook_deliveries_endpoint_idx
  ON webhook_deliveries (workspace_id, endpoint_id, created);

-- T009: stable (connector, external_id) -> node mapping (FR-032, SC-009). Guarantees one node per
-- external object on re-sync; namespaced per connector so a colliding external id from a different
-- source never clobbers an unrelated node. Mutable (last_seen rolls forward) so NOT append-only.
CREATE TABLE IF NOT EXISTS external_object_mappings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  connector_id uuid NOT NULL,
  external_id  text NOT NULL,
  node_id      uuid NOT NULL REFERENCES nodes(id),
  last_seen    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS external_object_mappings_key
  ON external_object_mappings (workspace_id, connector_id, external_id);
CREATE INDEX IF NOT EXISTS external_object_mappings_connector_idx
  ON external_object_mappings (workspace_id, connector_id);

-- T010: marketplace package bytes + detached signature store + non-node install bookkeeping. The
-- MarketplacePackage/PackageInstallation catalog entries are graph nodes; the BYTES + signature live
-- here (a node's jsonb properties are the wrong home for a binary payload). package_blobs is keyed by
-- (package node id) and is immutable once a version is published (no UPDATE path is exposed). The
-- contributed-egress bookkeeping records exactly which domains an install added so uninstall is exact
-- (FR-042, no orphaned grant).
CREATE TABLE IF NOT EXISTS package_blobs (
  package_id   uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  bytes        bytea NOT NULL,
  signature    text NOT NULL,
  public_key   text NOT NULL,
  created      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS package_install_grants (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id),
  installation_id uuid NOT NULL,
  domain          text NOT NULL,
  created         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS package_install_grants_install_idx
  ON package_install_grants (workspace_id, installation_id);
`;

// 051 notifications — delivery, inbox & routing. Additive only. A Notification is a graph \`node\`
// (\`type='notification'\`) and its subject link is a \`notified_about\` edge (Art. I — no shadow store),
// so the only NEW relational schema is durable operational state the graph is the wrong home for:
// per-recipient preferences (consumed by decide() as UserRules) and the per-notification-per-channel
// delivery ledger (bounded-retry + exactly-once). The producer's natural-event idempotency reuses the
// existing \`idempotency_keys\` table; follower resolution reads the Epic-050 \`subscribed_to\` edges.
// Note: the plan named this \`0004_notifications\`, but 0004 was already taken by \`0004_auth\`; migrations
// are append-only and numbered sequentially, so the real next slot is 0014.
const NOTIFICATIONS = `
-- T006: per-recipient, per-workspace notification preferences (FR-012). Consumed by decide() as a
-- UserRules shape: quiet-hours window (start/end UTC hour), a daily digest hour, an urgent-bypass flag,
-- and a per-category channel-selection map (jsonb: category -> ['in_app'|'email'|'push'][]). PK is the
-- natural (workspace_id, account_id) so a member has exactly one preference row per workspace and a
-- PATCH is an upsert. Mutable operational state, deliberately NOT append-only; carries workspace_id for
-- tenant isolation (Art. II). All hour columns are UTC, consistent with the engine.
CREATE TABLE IF NOT EXISTS notification_preferences (
  workspace_id      uuid NOT NULL,
  account_id        text NOT NULL,
  quiet_start_hour  int,
  quiet_end_hour    int,
  digest_hour       int,
  urgent_bypass     boolean NOT NULL DEFAULT true,
  category_channels jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, account_id)
);

-- T006: the per-notification-per-channel delivery ledger (FR-017/018, DeliveryAttempt entity). The
-- NATURAL KEY (notification_id, channel) is the PRIMARY KEY, so a retried delivery of the same
-- notification to the same channel collapses to ONE row (exactly-once per channel, INV-051-B). The
-- worker rolls attempt_count forward, records last_error, and flips status to a terminal value
-- (sent | failed) on success/exhaustion. Mutable operational state, NOT append-only; the meaningful
-- activity is reconcilable with the append-only audit (FR-030). Carries workspace_id (Art. II).
CREATE TABLE IF NOT EXISTS notification_deliveries (
  notification_id uuid NOT NULL,
  channel         text NOT NULL,
  workspace_id    uuid NOT NULL,
  status          text NOT NULL DEFAULT 'pending',
  attempt_count   int NOT NULL DEFAULT 0,
  last_error      text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, channel)
);
CREATE INDEX IF NOT EXISTS notification_deliveries_ws_idx
  ON notification_deliveries (workspace_id);

-- T006: due-notification polling index over the notification NODES. The worker scans for due items —
-- a notification whose status is still pending and whose scheduled_for (an extracted property) has
-- arrived. A partial expression index on (workspace_id, scheduled_for) over live, pending notification
-- nodes keeps the worker's "due now" scan tight even on a large workspace (SC-002 ≤5s poll). The
-- scheduled_for property is stored on the node's jsonb \`properties\` as an ISO UTC string.
CREATE INDEX IF NOT EXISTS notifications_due_poll_idx
  ON nodes (workspace_id, (properties->>'scheduledFor'))
  WHERE type = 'notification' AND deleted IS NULL AND properties->>'status' = 'pending';
`;

// 057 enterprise identity & compliance. Additive only. SSO/SCIM config, federated identities, the
// replay-defence ledger, per-subject crypto-shred keys, DSAR/erasure job records, retention rules,
// and legal holds are durable operational/config state the graph is the wrong home for — each carries
// workspace_id (Art. II). SCIM Groups are graph `nodes`; membership + legal_hold veto edges are
// `edges` rows (Art. I — no shadow store). Secrets (OIDC client secret, SAML signing material, SCIM
// token, wrapped subject key) are stored encrypted/non-reversibly (FR-045/FR-046). The tasks.md drafted
// this as `0007`, but migrations are append-only and numbered sequentially; the real next free slot
// after 0014 is 0015.
const ENTERPRISE_COMPLIANCE = `
-- SSO connections (SAML/OIDC) per workspace (FR-001). The OIDC client secret + SAML signing material
-- are stored encrypted-at-rest in \`secret_enc\` (an AES-GCM envelope), never returned in plaintext
-- after creation (FR-046). Public config (issuer, endpoints, signing cert/JWKS, audience/client id)
-- lives in \`config\` jsonb. Mutable operational config — NOT append-only.
CREATE TABLE IF NOT EXISTS sso_connections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  slug          text NOT NULL,
  kind          text NOT NULL,
  config        jsonb NOT NULL DEFAULT '{}'::jsonb,
  secret_enc    text,
  jit_enabled   boolean NOT NULL DEFAULT false,
  default_role  text NOT NULL DEFAULT 'member',
  enforced      boolean NOT NULL DEFAULT false,
  status        text NOT NULL DEFAULT 'enabled',
  created       timestamptz NOT NULL DEFAULT now(),
  updated       timestamptz NOT NULL DEFAULT now()
);
-- A connection is reached by (workspace, slug) on the callback/metadata routes.
CREATE UNIQUE INDEX IF NOT EXISTS sso_connections_slug_key
  ON sso_connections (workspace_id, slug);
CREATE INDEX IF NOT EXISTS sso_connections_ws_idx ON sso_connections (workspace_id);

-- Federated identity link: an \`accounts\` row bound to an IdP (issuer, subject) pair (FR-003). An
-- account may have a password credential AND one or more federated identities. Workspace-scoped so
-- the same external subject in two workspaces resolves two distinct principals (Art. II).
CREATE TABLE IF NOT EXISTS federated_identities (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  account_id    uuid NOT NULL REFERENCES accounts(id),
  connection_id uuid NOT NULL REFERENCES sso_connections(id),
  issuer        text NOT NULL,
  subject       text NOT NULL,
  created       timestamptz NOT NULL DEFAULT now()
);
-- One identity per (workspace, issuer, subject): a retried assertion links to exactly one account.
CREATE UNIQUE INDEX IF NOT EXISTS federated_identities_key
  ON federated_identities (workspace_id, issuer, subject);
CREATE INDEX IF NOT EXISTS federated_identities_account_idx
  ON federated_identities (workspace_id, account_id);

-- SSO assertion replay defence (FR-002): the set of seen assertion/token ids per connection. A
-- replayed assertion (same id) mints no second session. TTL-pruned by \`expires\`. Workspace-scoped.
CREATE TABLE IF NOT EXISTS sso_assertion_replay (
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  connection_id uuid NOT NULL REFERENCES sso_connections(id),
  assertion_id  text NOT NULL,
  expires       timestamptz NOT NULL,
  created       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, connection_id, assertion_id)
);
CREATE INDEX IF NOT EXISTS sso_assertion_replay_expires_idx
  ON sso_assertion_replay (expires);

-- SCIM connections per workspace (FR-009). The per-connection bearer token is stored ONLY as a
-- non-reversible digest (\`token_digest\`); verification is constant-time over the digest. The token is
-- shown once at creation, like an epic-041 API key (FR-046). Workspace-scoped; the resolved
-- ScimPrincipal is bound to exactly this workspace (Art. II).
CREATE TABLE IF NOT EXISTS scim_connections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  name          text NOT NULL DEFAULT '',
  token_digest  text NOT NULL,
  default_role  text NOT NULL DEFAULT 'member',
  status        text NOT NULL DEFAULT 'enabled',
  last_sync     timestamptz,
  created       timestamptz NOT NULL DEFAULT now(),
  updated       timestamptz NOT NULL DEFAULT now()
);
-- A presented bearer token resolves to exactly one connection by digest.
CREATE INDEX IF NOT EXISTS scim_connections_token_idx ON scim_connections (token_digest);
CREATE INDEX IF NOT EXISTS scim_connections_ws_idx ON scim_connections (workspace_id);

-- Per-subject crypto-shred key envelope (FR-021). The subject's personal content is encrypted under a
-- per-subject data key, itself wrapped by a workspace KEK and stored in \`wrapped_key\` (never returned
-- plaintext, FR-046). Erasure destroys the key by flipping \`shredded\` + clearing \`wrapped_key\`, so the
-- encrypted content becomes permanently unrecoverable. Mutable (the shred flips state) — NOT
-- append-only; the fact of erasure is recorded in the append-only audit_log. Workspace-scoped.
CREATE TABLE IF NOT EXISTS subject_keys (
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  subject_id    text NOT NULL,
  wrapped_key   text,
  shredded      boolean NOT NULL DEFAULT false,
  shredded_at   timestamptz,
  created       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, subject_id)
);

-- DSAR export job records (FR-017/FR-020): the durable record of who requested an export, for which
-- subject, when, the scope boundary, and the produced manifest. The export package itself is computed
-- on demand from the bounded subject subgraph (not stored). Workspace-scoped. NOT append-only.
CREATE TABLE IF NOT EXISTS dsar_jobs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  subject_id    text NOT NULL,
  requested_by  text NOT NULL,
  status        text NOT NULL DEFAULT 'completed',
  manifest      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dsar_jobs_ws_subject_idx ON dsar_jobs (workspace_id, subject_id);

-- Erasure job records (FR-025): drive idempotency (an erasure of an already-erased subject is a no-op
-- success) and the audited fact of erasure. \`pseudonym\` is the stable opaque token the subject is
-- replaced by everywhere. Workspace-scoped. NOT append-only (status may roll completed/deferred).
CREATE TABLE IF NOT EXISTS erasure_jobs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  subject_id    text NOT NULL,
  requested_by  text NOT NULL,
  status        text NOT NULL DEFAULT 'completed',
  pseudonym     text NOT NULL,
  reason        text,
  created       timestamptz NOT NULL DEFAULT now()
);
-- One terminal erasure per (workspace, subject): a retried erase collapses to one record (FR-025).
CREATE UNIQUE INDEX IF NOT EXISTS erasure_jobs_subject_key
  ON erasure_jobs (workspace_id, subject_id);

-- Retention rules (FR-027): a NovaQL scope query + an age threshold (seconds) + action=tombstone,
-- validated at definition time. The sweeper consumes live, enabled rules. Workspace-scoped. NOT
-- append-only (status enable/disable).
CREATE TABLE IF NOT EXISTS retention_rules (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id),
  name            text NOT NULL DEFAULT '',
  scope_query     text NOT NULL,
  age_seconds     bigint NOT NULL,
  action          text NOT NULL DEFAULT 'tombstone',
  status          text NOT NULL DEFAULT 'enabled',
  last_run        timestamptz,
  created         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS retention_rules_ws_idx ON retention_rules (workspace_id, status);

-- Legal holds (FR-032): the hold record (scope, reason, placed-by, status). Each covered node is
-- linked by a \`legal_hold\` veto edge (an \`edges\` row, Art. I) the sweeper + eraser refuse to cross.
-- A query-scoped hold re-evaluates its scope so later-matching data is covered (FR-034). Release
-- tombstones the veto edges + flips status. Workspace-scoped. NOT append-only.
CREATE TABLE IF NOT EXISTS legal_holds (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  name          text NOT NULL DEFAULT '',
  scope_query   text,
  subject_id    text,
  reason        text NOT NULL DEFAULT '',
  placed_by     text NOT NULL,
  status        text NOT NULL DEFAULT 'active',
  created       timestamptz NOT NULL DEFAULT now(),
  released_at   timestamptz
);
CREATE INDEX IF NOT EXISTS legal_holds_ws_status_idx ON legal_holds (workspace_id, status);
`;

const SHARES = `
-- 055 sharing, guest portals & public intake: durable stores for the public/guest/intake/embed
-- surfaces (constitution: durable state is durable — shares/revocation/intake/rate state survive a
-- restart and are correct across instances). Additive only; the leak-proof scope itself is built via
-- the existing ShareScope.forShare (no new scope model). Append-only triggers (0002) untouched.

-- A share record (FR-001) — a row, NOT a graph node. Workspace-keyed (Art. II). A high-entropy
-- unguessable token resolves WITHOUT a logged-in principal; \`kind\` opens a distinct trust boundary;
-- \`scope\` (jsonb) carries the explicit leak-filtered node-id set and/or a saved-NovaQL query ref;
-- \`revoked_at\` is a durable soft-revocation (FR-006, never a destructive delete — Art. V).
CREATE TABLE IF NOT EXISTS shares (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  kind          text NOT NULL CHECK (kind IN ('public_read','guest','intake','embed')),
  token         text NOT NULL,
  created_by    uuid,
  scope         jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at    timestamptz,
  revoked_at    timestamptz,
  created       timestamptz NOT NULL DEFAULT now(),
  updated       timestamptz NOT NULL DEFAULT now()
);
-- A token resolves to exactly one share row (FR-005 lookup is by token; uniqueness is the safety key).
CREATE UNIQUE INDEX IF NOT EXISTS shares_token_key ON shares (token);
CREATE INDEX IF NOT EXISTS shares_ws_kind_idx ON shares (workspace_id, kind);

-- An intake form definition (FR-016/FR-023): the field→property map + target node type + optional
-- workflow trigger + a published/closed flag, linked to its \`intake\`-kind share. Workspace-scoped.
CREATE TABLE IF NOT EXISTS intake_forms (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id),
  share_id      uuid REFERENCES shares(id),
  target_type   text NOT NULL,
  field_map     jsonb NOT NULL DEFAULT '{}'::jsonb,
  workflow_id   uuid,
  published     boolean NOT NULL DEFAULT false,
  created       timestamptz NOT NULL DEFAULT now(),
  updated       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS intake_forms_share_idx ON intake_forms (share_id);

-- A durable per-source fixed-window counter (FR-021/FR-028): invalid-token resolution throttling +
-- per-form/per-source intake rate limiting use this instead of an in-memory counter so the throttle is
-- correct across instances and survives a restart. \`workspace_id\` is nullable (an anonymous resolve
-- attempt has no workspace yet); the natural key is (source, window_start).
CREATE TABLE IF NOT EXISTS share_resolve_attempts (
  workspace_id  uuid,
  source        text NOT NULL,
  window_start  timestamptz NOT NULL,
  count         int NOT NULL DEFAULT 0,
  PRIMARY KEY (source, window_start)
);
CREATE INDEX IF NOT EXISTS share_resolve_attempts_window_idx ON share_resolve_attempts (source, window_start);
`;

// 092 (identity unification): bind a NovaFlow workspace to its LMS tenant (tenant-scoped identity).
// App-enforced (no cross-schema FK to public.tenants — the raw-pg/CRDT boundary). Nullable + additive.
const WORKSPACE_TENANT = `ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS tenant_id uuid;`;

export const MIGRATIONS: readonly Migration[] = [
  { name: '0001_init', sql: INIT },
  { name: '0002_append_only', sql: APPEND_ONLY },
  { name: '0003_idempotency', sql: IDEMPOTENCY },
  { name: '0004_auth', sql: AUTH },
  { name: '0005_node_title_search', sql: NODE_TITLE_SEARCH },
  { name: '0006_presence_conflict', sql: PRESENCE_CONFLICT },
  { name: '0007_audit_filter_index', sql: AUDIT_FILTER_INDEX },
  { name: '0008_audit_actor_text', sql: AUDIT_ACTOR_TEXT },
  { name: '0009_node_created_by_and_grants', sql: NODE_CREATED_BY_AND_GRANTS },
  { name: '0010_attachments', sql: ATTACHMENTS },
  { name: '0011_view_shares', sql: VIEW_SHARES },
  { name: '0012_collaboration', sql: COLLABORATION },
  { name: '0013_monetization', sql: MONETIZATION },
  { name: '0014_notifications', sql: NOTIFICATIONS },
  { name: '0015_enterprise_compliance', sql: ENTERPRISE_COMPLIANCE },
  { name: '0016_shares', sql: SHARES },
  { name: '0017_workspace_tenant', sql: WORKSPACE_TENANT },
];
