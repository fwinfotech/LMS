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
       WHERE table_schema='public' AND table_name = ANY($1)`,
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
         WHERE table_schema='public' AND table_name='accounts' AND column_name = ANY($1)`,
        [['credential_digest', 'credential_updated']],
      )
    ).rows.map((r) => r.column_name).sort();
    expect(cols).toEqual(['credential_digest', 'credential_updated']);

    const tables = (
      await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema='public' AND table_name = ANY($1)`,
        [['sessions', 'auth_attempts']],
      )
    ).rows.map((r) => r.table_name).sort();
    expect(tables).toEqual(['auth_attempts', 'sessions']);

    const sessIdx = (
      await pool.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE tablename='sessions'`)
    ).rows.map((r) => r.indexname);
    expect(sessIdx).toContain('sessions_token_digest_idx');
  });

  it('has bidirectional adjacency indexes + GIN + partial-live index', async () => {
    const idx = async (table: string) =>
      (
        await pool.query<{ indexname: string }>(
          `SELECT indexname FROM pg_indexes WHERE tablename=$1`,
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
});
