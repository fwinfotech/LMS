import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { githubConnector } from './providers/github';
import { makeConnectorHarness } from './test-support';

/**
 * INVARIANT: connector-sync-idempotent / external-id-mapping (060 SC-009; Art. I, Art. VI).
 *
 * Importing N external objects then re-syncing yields exactly N nodes (0 duplicates); a changed object
 * updates its single existing node; an interrupted-and-retried sync produces exactly one set.
 */
describe.skipIf(!hasTestDb)('INVARIANT connector-sync-idempotent / external-id-mapping (SC-009)', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const countNodes = async (ws: string, type: string) =>
    Number((await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM nodes WHERE workspace_id=$1 AND type=$2 AND deleted IS NULL`, [ws, type])).rows[0]!.n);

  it('imports N → re-sync yields exactly N nodes (0 duplicates); a change updates the single node', async () => {
    const ws = await newWs();
    const connectorId = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;

    const body1 = JSON.stringify([
      { id: 1, number: 1, title: 'A', state: 'open' },
      { id: 2, number: 2, title: 'B', state: 'open' },
    ]);
    const fetcher = vi.fn(async () => ({ status: 200, body: body1 }));
    const { engine } = makeConnectorHarness(pool, { fetcher });

    const r1 = await engine.sync({
      workspaceId: ws,
      connectorId,
      definition: githubConnector('octo/repo'),
      effectiveEgress: ['api.github.com'],
      credential: 'tok',
    });
    expect(r1.status).toBe('ok');
    expect(r1.nodesUpserted).toBe(2);
    expect(await countNodes(ws, 'GithubIssue')).toBe(2);

    // Re-sync with issue #2 changed (title B → B2). Still 2 nodes, the one node updated.
    const body2 = JSON.stringify([
      { id: 1, number: 1, title: 'A', state: 'open' },
      { id: 2, number: 2, title: 'B2', state: 'closed' },
    ]);
    fetcher.mockResolvedValue({ status: 200, body: body2 });
    const r2 = await engine.sync({
      workspaceId: ws,
      connectorId,
      definition: githubConnector('octo/repo'),
      effectiveEgress: ['api.github.com'],
      credential: 'tok',
    });
    expect(r2.status).toBe('ok');
    expect(await countNodes(ws, 'GithubIssue')).toBe(2);

    const changed = await pool.query<{ properties: { title: string; state: string } }>(
      `SELECT properties FROM external_object_mappings m JOIN nodes n ON n.id = m.node_id
       WHERE m.external_id = $1`,
      ['github:octo/repo#2'],
    );
    expect(changed.rows[0]!.properties.title).toBe('B2');
    expect(changed.rows[0]!.properties.state).toBe('closed');
  });

  it('a PR that closes an issue creates exactly one closes edge, idempotent on re-sync', async () => {
    const ws = await newWs();
    const connectorId = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
    const body = JSON.stringify([
      { id: 1, number: 1, title: 'issue', state: 'open' },
      { id: 2, number: 2, title: 'pr', state: 'open', pull_request: {}, closesIssue: 1 },
    ]);
    const fetcher = vi.fn(async () => ({ status: 200, body }));
    const { engine } = makeConnectorHarness(pool, { fetcher });
    const run = () =>
      engine.sync({ workspaceId: ws, connectorId, definition: githubConnector('o/r'), effectiveEgress: ['api.github.com'], credential: 't' });

    const r1 = await run();
    expect(r1.edgesUpserted).toBe(1);
    const r2 = await run(); // idempotent
    expect(r2.edgesUpserted).toBe(0);
    const edges = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM edges WHERE type='closes' AND deleted IS NULL`);
    expect(Number(edges.rows[0]!.n)).toBe(1);
  });
});
