/**
 * Read-scope enforcement helpers (055 FR-008/FR-009/FR-011). These are the pure, framework-agnostic
 * leak filters every public/guest/embed read path runs its results through. The scope is the
 * SERVER-resolved in-scope id set (never client input); these functions are the last line of defense
 * that a resolution can never return a node outside the scope or an edge that reveals an out-of-scope
 * endpoint.
 */

/** A minimal in-scope id set — anything with `has(id)` (e.g. a Set or a ShareScope). */
export interface ScopeSet {
  has(id: string): boolean;
}

/** Build a {@link ScopeSet} from an explicit id list (the persisted `scope.nodeIds`). */
export function scopeOf(ids: Iterable<string>): ScopeSet {
  const set = new Set(ids);
  return { has: (id: string) => set.has(id) };
}

/**
 * Return only the in-scope nodes (055 FR-008). A node that has since been deleted/moved out of the
 * sharer's legitimate visibility is simply omitted (the caller passes only live, re-validated nodes),
 * never served and never a 500 (FR-011).
 */
export function applyScope<T extends { id: string }>(nodes: readonly T[], scope: ScopeSet): T[] {
  return nodes.filter((n) => scope.has(n.id));
}

/**
 * Return only the edges whose BOTH endpoints are in scope (055 FR-009). An edge to an out-of-scope
 * node is omitted entirely — its id is never returned, so a resolution can never even reveal the
 * EXISTENCE/id of an out-of-scope endpoint. Edge endpoints are read from `from`/`to` (the graph-core
 * GraphEdge shape).
 */
export function filterEdges<T extends { from: string; to: string }>(
  edges: readonly T[],
  scope: ScopeSet,
): T[] {
  return edges.filter((e) => scope.has(e.from) && scope.has(e.to));
}
