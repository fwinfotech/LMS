/**
 * In-memory `SearchPort` adapter (FR-003). Exists to prove the port is genuinely swappable: it
 * satisfies the IDENTICAL contract as the Postgres adapter (ranking, workspace scoping, soft-delete
 * exclusion, empty/oversized-term handling) without any database. Used by the shared contract suite,
 * the isolation invariant, and the route's tests. NOT a production runtime (Assumptions).
 */
import { normalizeTerm } from './normalize';
import type { SearchHit, SearchPort, SearchQuery, SearchResult } from './port';

/** A node the in-memory corpus knows about. `deleted` mirrors the `nodes.deleted` soft-delete column. */
export interface SeededNode {
  readonly id: string;
  readonly workspaceId: string;
  readonly type: string;
  /** Title from `properties.title`; a missing title (undefined) is excluded from matches. */
  readonly title?: string;
  /** Soft-delete marker: a non-null value excludes the node from every result (FR-007). */
  readonly deleted?: string | null;
}

/**
 * Rank a node's folded title against the normalized query key + words. Higher is better. Mirrors the
 * intent of the Postgres adapter's ranking (FR-009): an exact title match ranks above a prefix match,
 * which ranks above a whole-word match, which ranks above a looser substring match. Returns 0 (no
 * match) when none of the query words appear, so the node is excluded.
 */
function rankTitle(foldedTitle: string, key: string, words: readonly string[]): number {
  if (foldedTitle === key) return 100;
  if (foldedTitle.startsWith(key)) return 80;

  const titleWords = foldedTitle.split(/\s+/).filter((w) => w.length > 0);
  const titleWordSet = new Set(titleWords);
  // Every query word must appear somewhere in the title (AND semantics) for a match.
  const allPresent = words.every((w) => foldedTitle.includes(w));
  if (!allPresent) return 0;

  if (words.every((w) => titleWordSet.has(w))) return 60; // whole-word matches
  if (titleWords.some((tw) => words.some((w) => tw.startsWith(w)))) return 40; // word-prefix
  return 20; // looser substring match
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export class InMemorySearchAdapter implements SearchPort {
  private readonly nodes: readonly SeededNode[];

  constructor(nodes: readonly SeededNode[] = []) {
    this.nodes = nodes;
  }

  // `async` so an oversized term surfaces as a REJECTED promise (matching the Pg adapter and the
  // port contract) rather than a synchronous throw at the call site.
  async search(query: SearchQuery): Promise<SearchResult> {
    const empty: SearchResult = { hits: [], total: 0, limit: query.limit, offset: query.offset };

    // Normalization is identical to the Pg adapter: empty/whitespace → empty success; oversized →
    // SearchTermTooLongError (thrown here, surfaced as the typed 422 by the route).
    const normalized = normalizeTerm(query.term);
    if (normalized.kind === 'empty') return empty;

    const { key, words } = normalized;

    const scored = this.nodes
      // Scope: caller's workspace only (FR-006) + live nodes only (FR-007) + has a title.
      .filter((n) => n.workspaceId === query.workspaceId && (n.deleted ?? null) === null && n.title != null)
      .map((n) => ({ node: n, rank: rankTitle(fold(n.title as string), key, words) }))
      .filter((s) => s.rank > 0)
      // Rank desc, then id asc for a stable, deterministic order.
      .sort((a, b) => (b.rank - a.rank) || a.node.id.localeCompare(b.node.id));

    const total = scored.length;
    const page = scored.slice(query.offset, query.offset + query.limit);
    const hits: SearchHit[] = page.map((s) => ({
      id: s.node.id,
      type: s.node.type,
      title: s.node.title as string,
      rank: s.rank,
    }));

    return { hits, total, limit: query.limit, offset: query.offset };
  }
}
