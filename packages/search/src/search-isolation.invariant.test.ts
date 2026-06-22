/**
 * NAMED SAFETY INVARIANT — **search workspace-and-read isolation** (constitution gate, FR-006/007/008,
 * SC-003/004).
 *
 * A search executed in workspace A with a given principal:
 *   - NEVER returns a node from workspace B (workspace isolation, Art. II);
 *   - NEVER returns a node the principal is not authorized to read (no auth side channel, Art. III);
 *   - NEVER returns a soft-deleted node (Art. V).
 *
 * The property is proven against BOTH adapters so it holds regardless of runtime: the in-memory
 * adapter always, and the Postgres adapter when TEST_DATABASE_URL is set. The read filter is applied
 * by the SearchService boundary, so authorization isolation holds even for an adapter that knows
 * nothing about permissions.
 */
import type { Pool } from '@repo/novaflow-database';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { InMemorySearchAdapter, type SeededNode } from './in-memory-adapter';
import { PgSearchAdapter } from './pg-adapter';
import type { SearchHit, SearchPort } from './port';
import { type ReadPredicate, SearchService } from './search-service';

const hasTestDb = !!process.env.TEST_DATABASE_URL;

// Corpus: workspace A holds public + private + a soft-deleted node; workspace B holds a node that
// must never leak into an A search. All titles contain "isolation" so a single term matches them all,
// making any leak immediately visible.
const CORPUS: readonly SeededNode[] = [
  { id: 'a-public-1', workspaceId: 'WS-A', type: 'Task', title: 'Isolation public one' },
  { id: 'a-public-2', workspaceId: 'WS-A', type: 'Doc', title: 'Isolation public two' },
  { id: 'a-private', workspaceId: 'WS-A', type: 'Task', title: 'Isolation private secret' },
  { id: 'a-deleted', workspaceId: 'WS-A', type: 'Task', title: 'Isolation deleted', deleted: '2026-01-01T00:00:00Z' },
  { id: 'b-secret', workspaceId: 'WS-B', type: 'Doc', title: 'Isolation cross workspace' },
];

// The principal may read everything in WS-A EXCEPT the private node.
const READABLE = new Set(['a-public-1', 'a-public-2']);
const canRead: ReadPredicate = (hit: SearchHit) => READABLE.has(hit.id);

function assertIsolated(hits: readonly SearchHit[]): void {
  const ids = hits.map((h) => h.id);
  // 1. no cross-workspace node.
  expect(ids).not.toContain('b-secret');
  // 2. no unauthorized node.
  expect(ids).not.toContain('a-private');
  // 3. no soft-deleted node.
  expect(ids).not.toContain('a-deleted');
  // every returned hit is an explicitly-readable WS-A node.
  for (const id of ids) expect(READABLE.has(id)).toBe(true);
}

function runIsolation(label: string, makePort: () => SearchPort | Promise<SearchPort>): void {
  describe(`INVARIANT search-isolation: ${label}`, () => {
    it('returns only authorized, live, in-workspace nodes for a WS-A search', async () => {
      const service = new SearchService(await makePort());
      const res = await service.search(
        { workspaceId: 'WS-A', term: 'isolation', limit: 50, offset: 0 },
        canRead,
      );
      assertIsolated(res.hits);
      // The two public nodes are present (sanity: the filter isn't trivially empty).
      expect(res.hits.map((h) => h.id).sort()).toEqual(['a-public-1', 'a-public-2']);
      // total never advertises the denied / cross-ws nodes.
      expect(res.total).toBeLessThanOrEqual(2);
    });

    it('a WS-B principal never sees WS-A nodes', async () => {
      const service = new SearchService(await makePort());
      const res = await service.search(
        { workspaceId: 'WS-B', term: 'isolation', limit: 50, offset: 0 },
        () => true,
      );
      expect(res.hits.map((h) => h.id)).toEqual(['b-secret']);
    });
  });
}

// In-memory: always.
runIsolation('in-memory', () => new InMemorySearchAdapter(CORPUS));

// Postgres: only when a test DB is configured (skips cleanly otherwise).
describe.skipIf(!hasTestDb)('INVARIANT search-isolation: postgres binding', () => {
  let pool: Pool;
  let wsA: string;
  let wsB: string;

  beforeAll(async () => {
    const { applyMigrations, createTestPool } = await import('@repo/novaflow-database/testing');
    pool = createTestPool();
    await applyMigrations(pool);
  });
  afterAll(async () => {
    if (pool) await pool.end();
  });

  beforeEach(async () => {
    const { resetDatabase } = await import('@repo/novaflow-database/testing');
    await resetDatabase(pool);
    wsA = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('A') RETURNING id`)).rows[0]!.id;
    wsB = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('B') RETURNING id`)).rows[0]!.id;
    const wsFor = (id: string) => (id.startsWith('a-') ? wsA : wsB);
    for (const n of CORPUS) {
      // The DB mints the uuid id; the synthetic marker in properties lets us map back to the read-set.
      await pool.query(
        `INSERT INTO nodes(workspace_id, type, properties, deleted)
         VALUES ($1,$2,$3::jsonb,$4)`,
        [
          wsFor(n.id),
          n.type,
          JSON.stringify(n.title != null ? { title: n.title, syntheticId: n.id } : { syntheticId: n.id }),
          n.deleted ?? null,
        ],
      );
    }
  });

  it('the named isolation property holds against real Postgres', async () => {
    // resolve real node ids by their synthetic marker so the read-set maps onto DB rows.
    const idBySynthetic = new Map<string, string>();
    const { rows } = await pool.query<{ id: string; s: string }>(
      `SELECT id, properties->>'syntheticId' AS s FROM nodes`,
    );
    for (const r of rows) idBySynthetic.set(r.s, r.id);

    const readableReal = new Set(
      ['a-public-1', 'a-public-2'].map((s) => idBySynthetic.get(s)!).filter(Boolean),
    );
    const pgCanRead: ReadPredicate = (hit) => readableReal.has(hit.id);

    const service = new SearchService(new PgSearchAdapter(pool));
    const res = await service.search(
      { workspaceId: wsA, term: 'isolation', limit: 50, offset: 0 },
      pgCanRead,
    );
    const ids = new Set(res.hits.map((h) => h.id));
    // cross-ws, private, deleted are all absent.
    expect(ids.has(idBySynthetic.get('b-secret')!)).toBe(false);
    expect(ids.has(idBySynthetic.get('a-private')!)).toBe(false);
    expect(ids.has(idBySynthetic.get('a-deleted')!)).toBe(false);
    // exactly the two readable public nodes.
    expect([...ids].sort()).toEqual([...readableReal].sort());
  });
});
