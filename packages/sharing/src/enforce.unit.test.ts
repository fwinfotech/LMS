import { describe, expect, it } from 'vitest';

import { applyScope, filterEdges, scopeOf } from './enforce';

describe('read-scope enforcement (055 FR-008/FR-009/FR-011)', () => {
  const scope = scopeOf(['a', 'b']);

  it('applyScope returns only in-scope nodes', () => {
    const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(applyScope(nodes, scope).map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('applyScope omits a since-deleted node (it is simply not in the live input)', () => {
    // The caller passes only live nodes; a deleted "b" never reaches the filter, never errors.
    const live = [{ id: 'a' }];
    expect(applyScope(live, scope).map((n) => n.id)).toEqual(['a']);
  });

  it('filterEdges returns an edge only when BOTH endpoints are in scope', () => {
    const edges = [
      { id: 'e1', from: 'a', to: 'b' }, // both in scope -> kept
      { id: 'e2', from: 'a', to: 'c' }, // partial -> dropped
      { id: 'e3', from: 'c', to: 'd' }, // neither -> dropped
    ];
    const kept = filterEdges(edges, scope);
    expect(kept.map((e) => e.id)).toEqual(['e1']);
  });

  it('a partially-in-scope edge never reveals the out-of-scope endpoint id', () => {
    const edges = [{ id: 'leak', from: 'a', to: 'secret-out-of-scope' }];
    const kept = filterEdges(edges, scope);
    expect(kept).toHaveLength(0);
    // The out-of-scope endpoint id appears nowhere in the returned payload.
    expect(JSON.stringify(kept)).not.toContain('secret-out-of-scope');
  });
});
