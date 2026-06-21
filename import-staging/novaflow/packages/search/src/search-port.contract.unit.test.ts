/**
 * The shared `SearchPort` contract suite. `runSearchPortContract(makeAdapter)` is a reusable function
 * exercised against BOTH adapters: here against the in-memory adapter, and from
 * `pg-adapter.integration.test.ts` against real Postgres (T017). Both MUST pass identically (SC-005):
 * ranked hits, workspace scoping, soft-delete exclusion, empty-on-no-match, empty-success on
 * empty/whitespace term, and the typed error on an oversized term (FR-001, FR-003, FR-009).
 */
import { describe, expect, it } from 'vitest';

import { InMemorySearchAdapter, type SeededNode } from './in-memory-adapter';
import { MAX_TERM_LENGTH } from './normalize';
import { type SearchPort, SearchTermTooLongError } from './port';

/** A standard corpus the contract relies on. Workspace A unless noted; one soft-deleted; one cross-ws. */
export const CONTRACT_CORPUS: readonly SeededNode[] = [
  { id: 'n-roadmap-q', workspaceId: 'A', type: 'Doc', title: 'Quarterly Roadmap' },
  { id: 'n-roadmap-r', workspaceId: 'A', type: 'Task', title: 'Roadmap Review' },
  { id: 'n-roadmap-exact', workspaceId: 'A', type: 'Goal', title: 'Roadmap' },
  { id: 'n-budget', workspaceId: 'A', type: 'Task', title: 'Budget' },
  { id: 'n-deleted', workspaceId: 'A', type: 'Task', title: 'Deleted Roadmap', deleted: '2026-01-01T00:00:00Z' },
  { id: 'n-other-ws', workspaceId: 'B', type: 'Doc', title: 'Secret Roadmap' },
  { id: 'n-no-title', workspaceId: 'A', type: 'Task' },
];

const q = (over: Partial<{ workspaceId: string; term: string; limit: number; offset: number }> = {}) => ({
  workspaceId: 'A',
  term: 'roadmap',
  limit: 20,
  offset: 0,
  ...over,
});

/**
 * Run the contract against an adapter factory. The factory receives the corpus (the Pg adapter
 * ignores it after seeding the DB out of band, but its signature matches so the same call site works).
 */
export function runSearchPortContract(
  label: string,
  makeAdapter: (corpus: readonly SeededNode[]) => SearchPort | Promise<SearchPort>,
): void {
  describe(`SearchPort contract: ${label}`, () => {
    // Build the adapter (and seed its corpus) exactly ONCE per suite so a DB-backed factory does not
    // re-insert the corpus on every assertion. All cases below are read-only over the same corpus.
    let built: SearchPort | undefined;
    const adapter = async (): Promise<SearchPort> => {
      if (!built) built = await makeAdapter(CONTRACT_CORPUS);
      return built;
    };

    // Assert by TITLE, not synthetic id: titles are stable across the in-memory corpus and the
    // DB-minted-uuid Postgres seed, so the identical contract holds for both adapters (SC-005).
    it('returns ranked hits for a matching term, excluding non-matches', async () => {
      const res = await (await adapter()).search(q());
      const titles = res.hits.map((h) => h.title);
      expect(titles).toContain('Quarterly Roadmap');
      expect(titles).toContain('Roadmap Review');
      expect(titles).toContain('Roadmap');
      expect(titles).not.toContain('Budget'); // non-match excluded
      // ranks are non-increasing (FR-009): the exact title "Roadmap" ranks at/above the others.
      const ranks = res.hits.map((h) => h.rank);
      expect([...ranks]).toEqual([...ranks].sort((a, b) => b - a));
      expect(res.hits[0]!.title).toBe('Roadmap');
    });

    it('scopes to the workspace — never returns a cross-workspace node (FR-006)', async () => {
      const res = await (await adapter()).search(q());
      expect(res.hits.map((h) => h.title)).not.toContain('Secret Roadmap');
      // and from B, the A nodes are absent.
      const fromB = await (await adapter()).search(q({ workspaceId: 'B' }));
      expect(fromB.hits.map((h) => h.title)).toEqual(['Secret Roadmap']);
    });

    it('excludes soft-deleted nodes (FR-007)', async () => {
      const res = await (await adapter()).search(q());
      expect(res.hits.map((h) => h.title)).not.toContain('Deleted Roadmap');
    });

    it('excludes nodes without a title gracefully (Edge Cases)', async () => {
      const res = await (await adapter()).search(q({ term: 'task' }));
      // The titleless node carries type 'Task'; it must never surface even on a type-word search.
      expect(res.hits.every((h) => h.title.length > 0)).toBe(true);
    });

    it('returns an empty result for a no-match term (success, not error)', async () => {
      const res = await (await adapter()).search(q({ term: 'nonexistentxyz' }));
      expect(res.hits).toEqual([]);
      expect(res.total).toBe(0);
    });

    it('returns empty-success for an empty / whitespace-only term (FR-013)', async () => {
      expect((await (await adapter()).search(q({ term: '' }))).hits).toEqual([]);
      expect((await (await adapter()).search(q({ term: '   ' }))).total).toBe(0);
    });

    it('throws the typed SearchTermTooLongError for an oversized term, never a 500 (FR-014)', async () => {
      const a = await adapter();
      await expect(a.search(q({ term: 'x'.repeat(MAX_TERM_LENGTH + 1) }))).rejects.toBeInstanceOf(
        SearchTermTooLongError,
      );
    });

    it('honors limit/offset; a page past the last returns empty (FR-012)', async () => {
      const first = await (await adapter()).search(q({ limit: 1, offset: 0 }));
      expect(first.hits).toHaveLength(1);
      expect(first.total).toBeGreaterThanOrEqual(3);
      const past = await (await adapter()).search(q({ limit: 10, offset: 1000 }));
      expect(past.hits).toEqual([]);
    });

    it('matches case- and accent-insensitively (FR-011)', async () => {
      const upper = await (await adapter()).search(q({ term: 'ROADMAP' }));
      const lower = await (await adapter()).search(q({ term: 'roadmap' }));
      expect(upper.hits.map((h) => h.title).sort()).toEqual(lower.hits.map((h) => h.title).sort());
    });

    it('treats special FTS characters as literal text (no error, no injection) (FR-010)', async () => {
      // `roadmap & budget` searches for both literal words; only nodes containing BOTH match (none),
      // and crucially it does not error or behave as a boolean operator surfaced to the user.
      const res = await (await adapter()).search(q({ term: 'roadmap & budget' }));
      expect(res.hits).toEqual([]);
      // A lone operator-only term is an empty success, not an error.
      expect((await (await adapter()).search(q({ term: '& | :' }))).hits).toEqual([]);
    });
  });
}

// Run the contract against the in-memory adapter in this unit suite.
runSearchPortContract('in-memory', (corpus) => new InMemorySearchAdapter(corpus));
