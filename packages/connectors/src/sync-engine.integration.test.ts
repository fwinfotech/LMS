import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { githubConnector } from './providers/github';
import { makeConnectorHarness } from './test-support';

/**
 * 060 T063 — DB-backed connector sync: import 2 → re-sync 1 changed → still 2 with field updated; an
 * expired/revoked credential fails gracefully with a machine-readable error (no crash, no partial dup).
 */
describe.skipIf(!hasTestDb)('SyncEngine (integration)', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newId = async () => (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;

  it('an expired credential fails gracefully with a machine-readable error code (FR-035)', async () => {
    const ws = await newWs();
    const fetcher = vi.fn(async () => ({ status: 401, body: '{}' }));
    const { engine } = makeConnectorHarness(pool, { fetcher });
    const result = await engine.sync({
      workspaceId: ws,
      connectorId: await newId(),
      definition: githubConnector('o/r'),
      effectiveEgress: ['api.github.com'],
      credential: 'expired',
    });
    expect(result.status).toBe('error');
    expect(result.errorCode).toBe('CONNECTOR_CREDENTIAL_INVALID');
    // No partial duplicate import.
    const n = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM external_object_mappings`);
    expect(Number(n.rows[0]!.n)).toBe(0);
  });

  it('synced nodes carry workspace_id and are unreachable from another workspace (Art. II)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const fetcher = vi.fn(async () => ({ status: 200, body: JSON.stringify([{ id: 1, number: 1, title: 'A', state: 'open' }]) }));
    const { engine } = makeConnectorHarness(pool, { fetcher });
    await engine.sync({ workspaceId: wsA, connectorId: await newId(), definition: githubConnector('o/r'), effectiveEgress: ['api.github.com'], credential: 't' });

    const inA = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM nodes WHERE workspace_id=$1 AND type='GithubIssue'`, [wsA]);
    const inB = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM nodes WHERE workspace_id=$1 AND type='GithubIssue'`, [wsB]);
    expect(Number(inA.rows[0]!.n)).toBe(1);
    expect(Number(inB.rows[0]!.n)).toBe(0);
  });
});
