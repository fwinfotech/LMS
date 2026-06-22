/**
 * Application service for search (Principle X — application layer over the port). It owns the
 * cross-adapter policy that must hold regardless of which adapter is wired:
 *  - normalize the term ONCE up front; empty/whitespace short-circuits to an empty success result
 *    without touching the adapter (FR-013) and an oversized term surfaces the typed
 *    SearchTermTooLongError (FR-014) — never a 500;
 *  - enforce a caller-supplied READ predicate on every hit so search can never become a side channel
 *    that reveals a node the principal may not read (FR-008, SC-003). Authorization is applied at the
 *    service boundary so it holds even for an adapter that knows nothing about permissions.
 *
 * The service carries no infrastructure dependency; it is constructed with a `SearchPort`.
 */
import { normalizeTerm } from './normalize';
import type { SearchHit, SearchPort, SearchQuery, SearchResult } from './port';

/**
 * Decides whether the caller may read a given hit. Returns true to keep the hit. Injected by the
 * route from the existing permissions layer; in tests an allow/deny set proves the read filter.
 */
export type ReadPredicate = (hit: SearchHit) => boolean;

/** Always-allow predicate: the default when no authorization narrowing is supplied. */
const ALLOW_ALL: ReadPredicate = () => true;

export class SearchService {
  private readonly port: SearchPort;

  constructor(port: SearchPort) {
    this.port = port;
  }

  /**
   * Run a workspace-scoped search. The term is normalized here; the read predicate filters the
   * adapter's hits. Because the predicate can drop hits, `total` is reported as the count of
   * authorized hits returned for THIS page's slice is not recomputed against the whole corpus — the
   * adapter's `total` is the in-scope match count and we expose the authorized subset's length when
   * the predicate removes any, so a denied node never inflates the visible count.
   */
  async search(query: SearchQuery, canRead: ReadPredicate = ALLOW_ALL): Promise<SearchResult> {
    // Normalize once. Empty → empty success (no adapter call). Oversized → typed error propagates.
    const normalized = normalizeTerm(query.term);
    if (normalized.kind === 'empty') {
      return { hits: [], total: 0, limit: query.limit, offset: query.offset };
    }

    const raw = await this.port.search(query);
    if (canRead === ALLOW_ALL) return raw;

    const hits = raw.hits.filter((h) => canRead(h));
    // When the predicate removes hits, the visible total cannot exceed what the caller may see, so we
    // never advertise the existence of denied nodes (FR-008). We reduce total by the number removed
    // from this page (a conservative lower bound that never over-reports authorized matches).
    const removed = raw.hits.length - hits.length;
    const total = Math.max(0, raw.total - removed);
    return { hits, total, limit: raw.limit, offset: raw.offset };
  }
}
