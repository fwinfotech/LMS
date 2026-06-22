import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from './testing/harness';

describe.skipIf(!hasTestDb)('database schema', () => {
  // Create the pool inside beforeAll, not in the describe body: skipIf still runs the
  // describe factory, so eager pool creation would throw when the DB env is absent.
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  it('creates the core graph + CRDT + audit tables', async () => {
    const { rows } = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='novaflow' AND table_name = ANY($1)`,
      [['accounts', 'audit_log', 'crdt_ops', 'crdt_snapshots', 'edges', 'nodes', 'workspaces']],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([
      'accounts',
      'audit_log',
      'crdt_ops',
      'crdt_snapshots',
      'edges',
      'nodes',
      'workspaces',
    ]);
  });

  it('0004_auth: accounts gained credential columns and the sessions table exists', async () => {
    const cols = (
      await pool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema='novaflow' AND table_name='accounts' AND column_name = ANY($1)`,
        [['credential_digest', 'credential_updated']],
      )
    ).rows.map((r) => r.column_name).sort();
    expect(cols).toEqual(['credential_digest', 'credential_updated']);

    const tables = (
      await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema='novaflow' AND table_name = ANY($1)`,
        [['sessions', 'auth_attempts']],
      )
    ).rows.map((r) => r.table_name).sort();
    expect(tables).toEqual(['auth_attempts', 'sessions']);

    const sessIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename='sessions'`)
    ).rows.map((r) => r.indexname);
    expect(sessIdx).toContain('sessions_token_digest_idx');
  });

  it('0005_node_title_search: nodes gained a generated title tsvector + its GIN index', async () => {
    // The generated tsvector column derived from properties->>'title' exists.
    const col = (
      await pool.query<{ column_name: string; is_generated: string }>(
        `SELECT column_name, is_generated FROM information_schema.columns
         WHERE table_schema='novaflow' AND table_name='nodes' AND column_name='title_tsv'`,
      )
    ).rows[0];
    expect(col?.column_name).toBe('title_tsv');
    expect(col?.is_generated).toBe('ALWAYS');

    // The GIN index over the title vector is present.
    const nodeIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename='nodes'`)
    ).rows.map((r) => r.indexname);
    expect(nodeIdx).toContain('nodes_title_tsv_gin');
    expect(nodeIdx).toContain('nodes_title_lower_idx');

    // The generated column tracks the title across create + update (FR-024): insert, then matching the
    // word via the tsvector @@ query finds it; updating the title re-derives the vector.
    const ws = (
      await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('TSV') RETURNING id`)
    ).rows[0]!.id;
    const id = (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1,'Task','{"title":"Quarterly Roadmap"}'::jsonb) RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;
    const hit = await pool.query(
      `SELECT id FROM nodes WHERE workspace_id=$1 AND deleted IS NULL AND title_tsv @@ to_tsquery('simple', 'roadmap')`,
      [ws],
    );
    expect(hit.rows.map((r) => (r as { id: string }).id)).toEqual([id]);

    await pool.query(`UPDATE nodes SET properties='{"title":"Budget"}'::jsonb WHERE id=$1`, [id]);
    const afterUpdate = await pool.query(
      `SELECT id FROM nodes WHERE workspace_id=$1 AND title_tsv @@ to_tsquery('simple', 'roadmap')`,
      [ws],
    );
    expect(afterUpdate.rowCount).toBe(0);
  });

  it('0006_presence_conflict: creates conflict_cards + presence with their indexes', async () => {
    const tables = (
      await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema='novaflow' AND table_name = ANY($1)`,
        [['conflict_cards', 'presence']],
      )
    ).rows.map((r) => r.table_name).sort();
    expect(tables).toEqual(['conflict_cards', 'presence']);

    const ccIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename='conflict_cards'`)
    ).rows.map((r) => r.indexname);
    expect(ccIdx).toContain('conflict_cards_open_key'); // partial unique (FR-006)
    expect(ccIdx).toContain('conflict_cards_ws_status_idx'); // filtered list (FR-003)

    const presIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename='presence'`)
    ).rows.map((r) => r.indexname);
    expect(presIdx).toContain('presence_node_last_seen_idx'); // viewer query + sweep (FR-015/FR-019)
  });

  it('0006: the partial-unique index rejects a second OPEN card on the same (workspace, node, field)', async () => {
    const ws = (
      await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('CC') RETURNING id`)
    ).rows[0]!.id;
    const node = (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;
    const insert = (status: string) =>
      pool.query(
        `INSERT INTO conflict_cards(id, workspace_id, node_id, field, candidates, owner, status)
         VALUES (gen_random_uuid(), $1, $2, 'status', '[]'::jsonb, 'alice', $3)`,
        [ws, node, status],
      );
    await insert('open');
    // Second OPEN row on the same key is rejected by the DB (INV-CONFLICT-DEDUP at the storage layer).
    await expect(insert('open')).rejects.toMatchObject({ code: '23505' });
    // A resolved row is exempt from the partial-unique index, so it inserts fine.
    await expect(insert('resolved')).resolves.toBeDefined();
  });

  it('has bidirectional adjacency indexes + GIN + partial-live index', async () => {
    const idx = async (table: string) =>
      (
        await pool.query<{ indexname: string }>(
          `SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename=$1`,
          [table],
        )
      ).rows.map((r) => r.indexname);
    const edgeIdx = await idx('edges');
    expect(edgeIdx).toContain('edges_out_idx');
    expect(edgeIdx).toContain('edges_in_idx');
    const nodeIdx = await idx('nodes');
    expect(nodeIdx).toContain('nodes_properties_gin');
    expect(nodeIdx).toContain('nodes_live_idx');
  });

  it('inserts and reads a Task node by (workspace_id, type)', async () => {
    const ws = (
      await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('Acme') RETURNING id`)
    ).rows[0]!.id;
    await pool.query(
      `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1, 'Task', '{"title":"Ship"}'::jsonb)`,
      [ws],
    );
    const { rows } = await pool.query<{ title: string }>(
      `SELECT properties->>'title' AS title FROM nodes WHERE workspace_id=$1 AND type='Task'`,
      [ws],
    );
    expect(rows[0]!.title).toBe('Ship');
  });

  it('traverses an edge from both endpoints (A depends_on B)', async () => {
    const ws = (
      await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)
    ).rows[0]!.id;
    const a = (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;
    const b = (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;
    await pool.query(
      `INSERT INTO edges(workspace_id, from_id, to_id, type) VALUES ($1,$2,$3,'depends_on')`,
      [ws, a, b],
    );
    // outgoing from A
    const out = await pool.query(
      `SELECT to_id FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='depends_on'`,
      [ws, a],
    );
    expect(out.rows[0]!.to_id).toBe(b);
    // incoming to B
    const inc = await pool.query(
      `SELECT from_id FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='depends_on'`,
      [ws, b],
    );
    expect(inc.rows[0]!.from_id).toBe(a);
  });

  it('0009_node_created_by_and_grants: nodes.created_by + the granted_access partial index exist', async () => {
    const col = (
      await pool.query<{ column_name: string; data_type: string; is_nullable: string }>(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns
         WHERE table_schema='novaflow' AND table_name='nodes' AND column_name='created_by'`,
      )
    ).rows[0];
    expect(col?.column_name).toBe('created_by');
    expect(col?.data_type).toBe('text');
    expect(col?.is_nullable).toBe('YES'); // pre-existing rows are null → workspace-administered

    const edgeIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename='edges'`)
    ).rows.map((r) => r.indexname);
    expect(edgeIdx).toContain('edges_granted_access_in_idx'); // inbound grant traversal (FR-015)
  });

  it('0010_attachments: the storage_config table + the pending-attachment partial index exist', async () => {
    const table = (
      await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema='novaflow' AND table_name='storage_config'`,
      )
    ).rows[0];
    expect(table?.table_name).toBe('storage_config');

    const nodeIdx = (
      await pool.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='novaflow' AND tablename='nodes'`,
      )
    ).rows;
    const pending = nodeIdx.find((i) => i.indexname === 'nodes_pending_attachments_idx');
    expect(pending).toBeDefined();
    // The partial predicate matches only pending attachment nodes (FR-017).
    expect(pending!.indexdef).toMatch(/type = 'attachment'/);
    expect(pending!.indexdef).toMatch(/'pending'/);
  });

  it('0010_attachments: the pending-attachment index covers only pending attachments', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('SC') RETURNING id`)).rows[0]!.id;
    await pool.query(
      `INSERT INTO nodes(workspace_id, type, properties) VALUES
        ($1,'attachment','{"status":"pending"}'::jsonb),
        ($1,'attachment','{"status":"ready"}'::jsonb),
        ($1,'Task','{"title":"t"}'::jsonb)`,
      [ws],
    );
    // The reaper's query (scoped by the partial index predicate) returns only the pending attachment.
    const { rows } = await pool.query<{ status: string }>(
      `SELECT properties->>'status' AS status FROM nodes
       WHERE type='attachment' AND properties->>'status'='pending' AND deleted IS NULL AND workspace_id=$1`,
      [ws],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('pending');
  });

  it('0011_view_shares: the view_shares token table + the shared_with natural-key index exist', async () => {
    const table = (
      await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema='novaflow' AND table_name='view_shares'`,
      )
    ).rows[0];
    expect(table?.table_name).toBe('view_shares');

    const cols = (
      await pool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema='novaflow' AND table_name='view_shares'`,
      )
    ).rows.map((r) => r.column_name).sort();
    expect(cols).toEqual(
      ['created_at', 'created_by', 'id', 'revoked_at', 'token', 'view_id', 'workspace_id'].sort(),
    );

    const edgeIdx = (
      await pool.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='novaflow' AND tablename='edges'`,
      )
    ).rows;
    const natural = edgeIdx.find((i) => i.indexname === 'edges_shared_with_natural_key');
    expect(natural).toBeDefined();
    expect(natural!.indexdef).toMatch(/UNIQUE/);
    expect(natural!.indexdef).toMatch(/'shared_with'/);
  });

  it('0011_view_shares: the shared_with natural key is unique on (workspace, view, recipient) for live edges', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('VS') RETURNING id`)).rows[0]!.id;
    const view = (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES($1,'View') RETURNING id`, [ws])).rows[0]!.id;
    // A member share is a self-edge (to_id = the View) carrying the recipient ACCOUNT id in properties.
    const share = (r: string) =>
      pool.query(`INSERT INTO edges(workspace_id, from_id, to_id, type, properties) VALUES($1,$2,$2,'shared_with',$3::jsonb)`, [ws, view, JSON.stringify({ recipient: r })]);
    await share('acctB');
    // A second live shared_with edge with the same (view, recipient) violates the natural key.
    await expect(share('acctB')).rejects.toThrow();
    // A different recipient on the same view is allowed.
    await expect(share('acctC')).resolves.toBeTruthy();

    // A unique token maps to one row; a duplicate token is rejected.
    await pool.query(`INSERT INTO view_shares(view_id, workspace_id, token) VALUES($1,$2,'tok-1')`, [view, ws]);
    await expect(
      pool.query(`INSERT INTO view_shares(view_id, workspace_id, token) VALUES($1,$2,'tok-1')`, [view, ws]),
    ).rejects.toThrow();
  });

  it('0012_collaboration: the natural-key + reverse indexes, outbox, and rate-limit table exist', async () => {
    const edgeIdx = (
      await pool.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='novaflow' AND tablename='edges'`,
      )
    ).rows;
    const reacted = edgeIdx.find((i) => i.indexname === 'edges_reacted_to_natural_key');
    expect(reacted).toBeDefined();
    expect(reacted!.indexdef).toMatch(/UNIQUE/);
    expect(reacted!.indexdef).toMatch(/'reacted_to'/);
    const subscribed = edgeIdx.find((i) => i.indexname === 'edges_subscribed_to_natural_key');
    expect(subscribed).toBeDefined();
    expect(subscribed!.indexdef).toMatch(/UNIQUE/);
    const mentions = edgeIdx.find((i) => i.indexname === 'edges_mentions_recipient_idx');
    expect(mentions).toBeDefined();
    expect(mentions!.indexdef).toMatch(/'mentions'/);

    const tables = (
      await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema='novaflow' AND table_name = ANY($1)`,
        [['notification_outbox', 'collab_rate_limits']],
      )
    ).rows.map((r) => r.table_name).sort();
    expect(tables).toEqual(['collab_rate_limits', 'notification_outbox']);

    const outboxIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename='notification_outbox'`)
    ).rows.map((r) => r.indexname);
    expect(outboxIdx).toContain('notification_outbox_dedup_key');
    expect(outboxIdx).toContain('notification_outbox_undelivered_idx');
  });

  it('0012_collaboration: reacted_to/subscribed_to natural keys reject a duplicate live insert', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('CB') RETURNING id`)).rows[0]!.id;
    const target = (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES($1,'Task') RETURNING id`, [ws])).rows[0]!.id;

    // Reactor/follower are ACCOUNT ids in properties; the edge is a self-edge on the target node.
    const react = (emoji: string) =>
      pool.query(`INSERT INTO edges(workspace_id, from_id, to_id, type, properties) VALUES($1,$2,$2,'reacted_to',$3::jsonb)`, [ws, target, JSON.stringify({ actor: 'acctA', emoji })]);
    await react('👍');
    // Same (target, actor, emoji) live → rejected.
    await expect(react('👍')).rejects.toMatchObject({ code: '23505' });
    // A different emoji from the same member on the same target is allowed.
    await expect(react('🎉')).resolves.toBeDefined();

    const follow = () =>
      pool.query(`INSERT INTO edges(workspace_id, from_id, to_id, type, properties) VALUES($1,$2,$2,'subscribed_to',$3::jsonb)`, [ws, target, JSON.stringify({ actor: 'acctA' })]);
    await follow();
    await expect(follow()).rejects.toMatchObject({ code: '23505' });

    // The outbox dedup key is unique per workspace.
    const enqueue = () =>
      pool.query(`INSERT INTO notification_outbox(workspace_id, recipient_id, target_id, reason, dedup_key) VALUES($1,'b',$2,'mention','k1')`, [ws, target]);
    await enqueue();
    await expect(enqueue()).rejects.toMatchObject({ code: '23505' });
  });

  it('0013_monetization: all new tables exist (T011)', async () => {
    const expected = [
      'provider_events',
      'usage_records',
      'webhook_deliveries',
      'external_object_mappings',
      'package_blobs',
      'package_install_grants',
    ];
    const { rows } = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='novaflow' AND table_name = ANY($1)`,
      [expected],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...expected].sort());
  });

  it('0013_monetization: unique indexes enforce exactly-once / one-node-per-external-object', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('M') RETURNING id`)).rows[0]!.id;

    // provider_events: same (provider, provider_event_id) applies once.
    const ev = () =>
      pool.query(`INSERT INTO provider_events(provider, provider_event_id, workspace_id) VALUES('stripe','evt_1',$1)`, [ws]);
    await ev();
    await expect(ev()).rejects.toMatchObject({ code: '23505' });

    // usage_records: same (workspace, idempotency_key) records once.
    const usage = () =>
      pool.query(`INSERT INTO usage_records(workspace_id, metric, period, idempotency_key) VALUES($1,'api_call','2026-06','uk1')`, [ws]);
    await usage();
    await expect(usage()).rejects.toMatchObject({ code: '23505' });

    // webhook_deliveries: same (endpoint_id, logical_event_id) delivered once.
    const endpoint = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
    const del = () =>
      pool.query(`INSERT INTO webhook_deliveries(workspace_id, endpoint_id, logical_event_id, idempotency_key) VALUES($1,$2,'le_1','ik_1')`, [ws, endpoint]);
    await del();
    await expect(del()).rejects.toMatchObject({ code: '23505' });

    // external_object_mappings: same (workspace, connector, external_id) maps once.
    const connector = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
    const node = (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES($1,'GithubIssue') RETURNING id`, [ws])).rows[0]!.id;
    const map = () =>
      pool.query(`INSERT INTO external_object_mappings(workspace_id, connector_id, external_id, node_id) VALUES($1,$2,'ext_1',$3)`, [ws, connector, node]);
    await map();
    await expect(map()).rejects.toMatchObject({ code: '23505' });
  });

  it('0014_notifications: the prefs + deliveries tables and the due-poll index exist (T007)', async () => {
    const tables = (
      await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema='novaflow' AND table_name = ANY($1)`,
        [['notification_preferences', 'notification_deliveries']],
      )
    ).rows.map((r) => r.table_name).sort();
    expect(tables).toEqual(['notification_deliveries', 'notification_preferences']);

    // notification_preferences PK is the natural (workspace_id, account_id).
    const prefPk = (
      await pool.query<{ column_name: string }>(
        `SELECT a.attname AS column_name
         FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
         WHERE i.indrelid = 'notification_preferences'::regclass AND i.indisprimary`,
      )
    ).rows.map((r) => r.column_name).sort();
    expect(prefPk).toEqual(['account_id', 'workspace_id']);

    // notification_deliveries PK is the natural (notification_id, channel) — exactly-once per channel.
    const delPk = (
      await pool.query<{ column_name: string }>(
        `SELECT a.attname AS column_name
         FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
         WHERE i.indrelid = 'notification_deliveries'::regclass AND i.indisprimary`,
      )
    ).rows.map((r) => r.column_name).sort();
    expect(delPk).toEqual(['channel', 'notification_id']);

    // The due-poll partial index over the notification NODES exists with the right predicate.
    const nodeIdx = (
      await pool.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='novaflow' AND tablename='nodes'`,
      )
    ).rows;
    const due = nodeIdx.find((i) => i.indexname === 'notifications_due_poll_idx');
    expect(due).toBeDefined();
    expect(due!.indexdef).toMatch(/type = 'notification'/);
    expect(due!.indexdef).toMatch(/'pending'/);
  });

  it('0014_notifications: the deliveries natural key rejects a duplicate (notification_id, channel) (INV-051-B storage)', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('NT') RETURNING id`)).rows[0]!.id;
    const notif = (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES($1,'notification') RETURNING id`, [ws])).rows[0]!.id;
    const ins = () =>
      pool.query(
        `INSERT INTO notification_deliveries(notification_id, channel, workspace_id) VALUES($1,'in_app',$2)`,
        [notif, ws],
      );
    await ins();
    // A retried delivery to the same channel collapses (exactly-once per channel).
    await expect(ins()).rejects.toMatchObject({ code: '23505' });
    // A different channel for the same notification is allowed (one effect per channel).
    await expect(
      pool.query(`INSERT INTO notification_deliveries(notification_id, channel, workspace_id) VALUES($1,'email',$2)`, [notif, ws]),
    ).resolves.toBeDefined();
  });

  it('0014_notifications: a member has exactly one preference row per workspace (upsert key)', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('NP') RETURNING id`)).rows[0]!.id;
    const ins = () =>
      pool.query(`INSERT INTO notification_preferences(workspace_id, account_id) VALUES($1,'acctA')`, [ws]);
    await ins();
    await expect(ins()).rejects.toMatchObject({ code: '23505' });
  });

  // 057 T008: all enterprise-compliance tables exist, each carries a NOT NULL workspace_id (Art. II),
  // and the key indexes/uniqueness constraints are present.
  const COMPLIANCE_TABLES = [
    'sso_connections',
    'federated_identities',
    'sso_assertion_replay',
    'scim_connections',
    'subject_keys',
    'dsar_jobs',
    'erasure_jobs',
    'retention_rules',
    'legal_holds',
  ];

  it('0015_enterprise_compliance: all new tables exist (T006/T008)', async () => {
    const { rows } = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='novaflow' AND table_name = ANY($1)`,
      [COMPLIANCE_TABLES],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...COMPLIANCE_TABLES].sort());
  });

  it('0015_enterprise_compliance: every new table has workspace_id NOT NULL (Art. II)', async () => {
    for (const table of COMPLIANCE_TABLES) {
      const col = (
        await pool.query<{ is_nullable: string }>(
          `SELECT is_nullable FROM information_schema.columns
           WHERE table_schema='novaflow' AND table_name=$1 AND column_name='workspace_id'`,
          [table],
        )
      ).rows[0];
      expect(col, `${table}.workspace_id should exist`).toBeDefined();
      expect(col!.is_nullable, `${table}.workspace_id should be NOT NULL`).toBe('NO');
    }
  });

  it('0015_enterprise_compliance: uniqueness + indexes enforce idempotency/replay/lookup', async () => {
    const ssoIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename='sso_connections'`)
    ).rows.map((r) => r.indexname);
    expect(ssoIdx).toContain('sso_connections_slug_key'); // (workspace, slug) unique

    const fedIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename='federated_identities'`)
    ).rows.map((r) => r.indexname);
    expect(fedIdx).toContain('federated_identities_key'); // (workspace, issuer, subject) unique

    const erasureIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='novaflow' AND tablename='erasure_jobs'`)
    ).rows.map((r) => r.indexname);
    expect(erasureIdx).toContain('erasure_jobs_subject_key'); // one erasure per (workspace, subject)
  });

  it('0015_enterprise_compliance: federated identity natural key rejects a duplicate (issuer, subject)', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('EC') RETURNING id`)).rows[0]!.id;
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('e@x.com') RETURNING id`)).rows[0]!.id;
    const conn = (
      await pool.query<{ id: string }>(
        `INSERT INTO sso_connections(workspace_id, slug, kind, secret_enc) VALUES($1,'okta','oidc','x') RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;
    const link = () =>
      pool.query(
        `INSERT INTO federated_identities(workspace_id, account_id, connection_id, issuer, subject)
         VALUES($1,$2,$3,'https://idp','sub-1')`,
        [ws, acct, conn],
      );
    await link();
    await expect(link()).rejects.toMatchObject({ code: '23505' });

    // The erasure job natural key is one-per-subject.
    const erase = () =>
      pool.query(`INSERT INTO erasure_jobs(workspace_id, subject_id, requested_by, pseudonym) VALUES($1,'subj','off','erased:1')`, [ws]);
    await erase();
    await expect(erase()).rejects.toMatchObject({ code: '23505' });
  });
});
