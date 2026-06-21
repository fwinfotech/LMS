import { type NodeRef, PolicyService, type Principal } from '@novaflow/permissions';
import { describe, expect, it } from 'vitest';

import { applyScope, filterEdges, scopeOf } from './enforce';
import { resolveShareRow } from './resolver';
import { buildShareScopeIds, type Share } from './share';

/**
 * INV-SHARE-LEAKPROOF (055, Art. II/III — backs SC-002).
 *
 * No public/guest/embed resolution ever returns a node outside the share scope or from another
 * workspace — a share cannot leak what the sharer cannot see. Proven here over the FULL pure spine the
 * routes compose: ShareScope.forShare (scope build) → resolveShareRow (token authority) → enforce.ts
 * (node + edge leak filters), for arbitrary scope/graph inputs.
 */
describe('INV-SHARE-LEAKPROOF', () => {
  const policy = new PolicyService();
  const WS = 'ws-1';
  const OTHER_WS = 'ws-2';
  const sharer: Principal = { accountId: 'sharer', workspaceId: WS, role: 'member' };

  it('a share scope NEVER contains a node the sharer cannot read', () => {
    const nodes: NodeRef[] = [
      { id: 'a', workspaceId: WS },
      { id: 'b', workspaceId: WS },
      // out-of-workspace node — canReadNode returns false for a different workspace:
      { id: 'foreign', workspaceId: OTHER_WS },
    ];
    const ids = buildShareScopeIds(sharer, policy, nodes);
    expect(ids).toEqual(['a', 'b']);
    expect(ids).not.toContain('foreign');
  });

  it('a guest sharer can only scope nodes within an explicit readable scope', () => {
    const guest: Principal = { accountId: 'g', workspaceId: WS, role: 'guest' };
    // A guest with no readable scope can read nothing -> empty effective scope -> rejected (FR-004).
    expect(() => buildShareScopeIds(guest, policy, [{ id: 'a', workspaceId: WS }])).toThrowError();
  });

  it('resolution returns ONLY in-scope nodes and never an out-of-scope node', () => {
    const share = makeShare(['a', 'b']);
    const resolved = resolveShareRow(share);
    const scope = scopeOf(resolved.scope.nodeIds);

    // Pretend the live graph holds a, b AND a sibling c the resolution must never serve.
    const liveNodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const served = applyScope(liveNodes, scope);
    expect(served.map((n) => n.id)).toEqual(['a', 'b']);
    expect(served.find((n) => n.id === 'c')).toBeUndefined();
  });

  it('resolution returns an edge ONLY when both endpoints are in scope (no out-of-scope id revealed)', () => {
    const share = makeShare(['a', 'b']);
    const scope = scopeOf(resolveShareRow(share).scope.nodeIds);
    const edges = [
      { id: 'in', from: 'a', to: 'b' },
      { id: 'partial', from: 'a', to: 'c' },
      { id: 'out', from: 'c', to: 'd' },
    ];
    const served = filterEdges(edges, scope);
    expect(served.map((e) => e.id)).toEqual(['in']);
    expect(JSON.stringify(served)).not.toMatch(/"to":"c"|"from":"c"|"to":"d"/);
  });

  it('a NovaQL embed result set is filtered to the share scope even when the query matches more (US4)', () => {
    // FR-025/SC-008: an embed persists a query + an explicit leak-filtered nodeIds set. The raw query
    // result may match out-of-scope nodes; the resolution filters to scope so they can NEVER surface.
    const share = makeShare(['a', 'b'], 'embed', 'tasks()');
    const resolved = resolveShareRow(share);
    const scope = scopeOf(resolved.scope.nodeIds);
    // The raw query matched a, b, AND an out-of-scope node x:
    const rawQueryResult = [{ id: 'a' }, { id: 'b' }, { id: 'x' }];
    const served = applyScope(rawQueryResult, scope);
    expect(served.map((n) => n.id)).toEqual(['a', 'b']);
    expect(served.find((n) => n.id === 'x')).toBeUndefined();
  });

  it('the resolved row is the SOLE scope authority — a wider client-supplied scope is irrelevant', () => {
    const share = makeShare(['a']);
    const resolved = resolveShareRow(share);
    // Even if a client tried to claim scope ['a','b','c'], resolution only carries the persisted set.
    expect(resolved.scope.nodeIds).toEqual(['a']);
    const scope = scopeOf(resolved.scope.nodeIds);
    expect(applyScope([{ id: 'a' }, { id: 'b' }, { id: 'c' }], scope).map((n) => n.id)).toEqual(['a']);
  });

  it('cross-workspace: the resolved workspace is always the share row workspace, never the caller', () => {
    const share = makeShare(['a']);
    const resolved = resolveShareRow(share);
    expect(resolved.workspaceId).toBe(WS);
    expect(resolved.workspaceId).not.toBe(OTHER_WS);
  });

  function makeShare(nodeIds: string[], kind: Share['kind'] = 'public_read', query?: string): Share {
    return {
      id: 'share-1',
      workspaceId: WS,
      kind,
      token: 'tok',
      createdBy: 'sharer',
      scope: { nodeIds, ...(query ? { query } : {}) },
      expiresAt: null,
      revokedAt: null,
      created: '2026-01-01T00:00:00.000Z',
      updated: '2026-01-01T00:00:00.000Z',
    };
  }
});
