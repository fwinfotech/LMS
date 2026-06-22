/**
 * Postgres adapter integration tests (T016/T017/T034). Seed real nodes via the test DB and assert
 * ranking order, workspace scoping, soft-delete exclusion, and special-character literal handling
 * against real Postgres + the generated tsvector index. Also runs the SHARED contract suite (T017)
 * so the Pg adapter provably passes the identical contract as the in-memory adapter (SC-005), and a
 * performance sanity assertion over a large corpus (T034, SC-002). Skips cleanly without
 * TEST_DATABASE_URL.
 */
import type { Pool } from '@repo/novaflow-database';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { SeededNode } from './in-memory-adapter';
import { PgSearchAdapter } from './pg-adapter';
import type { SearchPort } from './port';
import { runSearchPortContract } from './search-port.contract.unit.test';

const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('PgSearchAdapter (integration)', () => {
  let pool: Pool;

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
  });

  const newWs = async (name = 'W') =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES($1) RETURNING id`, [name]))
      .rows[0]!.id;

  const seed = async (ws: string, type: string, title: string | null, deleted: string | null = null) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties, deleted) VALUES ($1,$2,$3::jsonb,$4) RETURNING id`,
        [ws, type, JSON.stringify(title != null ? { title } : {}), deleted],
      )
    ).rows[0]!.id;

  it('ranks an exact/prefix title above a looser substring match (FR-009)', async () => {
    const ws = await newWs();
    const exact = await seed(ws, 'Goal', 'Roadmap');
    const prefix = await seed(ws, 'Doc', 'Roadmap planning session');
    const word = await seed(ws, 'Task', 'Quarterly Roadmap');
    await seed(ws, 'Task', 'Budget');

    const res = await new PgSearchAdapter(pool).search({ workspaceId: ws, term: 'roadmap', limit: 20, offset: 0 });
    const ids = res.hits.map((h) => h.id);
    expect(ids).toContain(exact);
    expect(ids).toContain(prefix);
    expect(ids).toContain(word);
    // ranks are non-increasing and the exact match leads.
    const ranks = res.hits.map((h) => h.rank);
    expect([...ranks]).toEqual([...ranks].sort((a, b) => b - a));
    expect(res.hits[0]!.id).toBe(exact);
  });

  it('scopes to the workspace and excludes soft-deleted + cross-workspace nodes (FR-006/007)', async () => {
    const a = await newWs('A');
    const b = await newWs('B');
    const live = await seed(a, 'Task', 'Roadmap alpha');
    await seed(a, 'Task', 'Roadmap deleted', '2026-01-01T00:00:00Z');
    await seed(b, 'Task', 'Roadmap in B');

    const res = await new PgSearchAdapter(pool).search({ workspaceId: a, term: 'roadmap', limit: 20, offset: 0 });
    expect(res.hits.map((h) => h.id)).toEqual([live]);
    expect(res.total).toBe(1);
  });

  it('treats special FTS characters as literal — no error, no operator injection (FR-010)', async () => {
    const ws = await newWs();
    await seed(ws, 'Task', 'Roadmap');
    await seed(ws, 'Task', 'Budget');
    const adapter = new PgSearchAdapter(pool);
    // `roadmap & budget` must not behave as a boolean op surfaced to the user nor raise; both literal
    // words required → no single node has both → empty, but crucially it does not throw.
    const res = await adapter.search({ workspaceId: ws, term: 'roadmap & budget', limit: 20, offset: 0 });
    expect(res.hits).toEqual([]);
    // a term that is only operator characters is an empty success, never a 500.
    const ops = await adapter.search({ workspaceId: ws, term: '& | : ( )', limit: 20, offset: 0 });
    expect(ops.hits).toEqual([]);
    // a quoted term searches the literal word inside.
    const quoted = await adapter.search({ workspaceId: ws, term: '"roadmap"', limit: 20, offset: 0 });
    expect(quoted.hits.map((h) => h.title)).toContain('Roadmap');
  });

  it('paginates: limit/offset bound the page; a page past the last is empty (FR-012)', async () => {
    const ws = await newWs();
    for (let i = 0; i < 5; i += 1) await seed(ws, 'Task', `Roadmap item ${i}`);
    const adapter = new PgSearchAdapter(pool);
    const first = await adapter.search({ workspaceId: ws, term: 'roadmap', limit: 2, offset: 0 });
    expect(first.hits).toHaveLength(2);
    expect(first.total).toBe(5);
    const past = await adapter.search({ workspaceId: ws, term: 'roadmap', limit: 2, offset: 100 });
    expect(past.hits).toEqual([]);
  });

  // T034 / SC-002: first page within the 300 ms service-boundary budget over a large live corpus.
  it('returns the first page within the 300 ms budget for a large corpus (SC-002)', async () => {
    const ws = await newWs('Perf');
    // 10k+ live nodes (per SC-002), titled so the term matches a meaningful subset.
    const values: string[] = [];
    const params: unknown[] = [];
    let p = 1;
    for (let i = 0; i < 10_000; i += 1) {
      const title = i % 5 === 0 ? `Quarterly Roadmap ${i}` : `Unrelated node ${i}`;
      values.push(`($${p++}, 'Task', $${p++}::jsonb)`);
      params.push(ws, JSON.stringify({ title }));
    }
    // batch insert in chunks to keep parameter counts sane.
    const CHUNK = 1000;
    for (let i = 0; i < values.length; i += CHUNK) {
      const v = values.slice(i, i + CHUNK);
      const pr = params.slice(i * 2, (i + CHUNK) * 2);
      // re-number placeholders for the chunk.
      let n = 1;
      const renum = v.map((row) => row.replace(/\$\d+/g, () => `$${n++}`));
      await pool.query(`INSERT INTO nodes(workspace_id, type, properties) VALUES ${renum.join(',')}`, pr);
    }

    const adapter = new PgSearchAdapter(pool);
    const start = performance.now();
    const res = await adapter.search({ workspaceId: ws, term: 'roadmap', limit: 20, offset: 0 });
    const elapsed = performance.now() - start;
    expect(res.hits.length).toBe(20);
    expect(res.total).toBe(2000);
    expect(elapsed).toBeLessThan(300);
  }, 30_000);

});

// T017: the SAME contract suite against the Pg adapter, in its own lifecycle (no per-test reset — the
// contract is read-only over a corpus seeded ONCE) so both adapters provably pass the identical
// contract (SC-005). The factory seeds the corpus into two workspaces (A, B) and wraps the adapter so
// the contract's logical 'A'/'B' workspace ids map to the real workspace uuids.
describe.skipIf(!hasTestDb)('shared SearchPort contract against Postgres', () => {
  let pool: Pool;

  beforeAll(async () => {
    const { applyMigrations, createTestPool, resetDatabase } = await import('@repo/novaflow-database/testing');
    pool = createTestPool();
    await applyMigrations(pool);
    await resetDatabase(pool);
  });
  afterAll(async () => {
    if (pool) await pool.end();
  });

  runSearchPortContract('postgres', async (corpus: readonly SeededNode[]) => {
    const newWs = async (name: string) =>
      (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES($1) RETURNING id`, [name])).rows[0]!.id;
    const wsA = await newWs('contract-A');
    const wsB = await newWs('contract-B');
    const map: Record<string, string> = { A: wsA, B: wsB };
    for (const n of corpus) {
      await pool.query(
        `INSERT INTO nodes(workspace_id, type, properties, deleted) VALUES ($1,$2,$3::jsonb,$4)`,
        [map[n.workspaceId], n.type, JSON.stringify(n.title != null ? { title: n.title } : {}), n.deleted ?? null],
      );
    }
    const inner = new PgSearchAdapter(pool);
    const wrapped: SearchPort = {
      search: (q) => inner.search({ ...q, workspaceId: map[q.workspaceId] ?? q.workspaceId }),
    };
    return wrapped;
  });
});
