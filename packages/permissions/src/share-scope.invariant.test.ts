import { describe, expect, it } from 'vitest';

import { type NodeRef, PolicyService, type Principal } from './policy';
import { ShareScope } from './share-scope';

/**
 * SHARE-SCOPE (PRD §6.3, §9.3): a public share / guest portal cannot leak nodes the sharer
 * cannot see. The scope is built only from nodes the sharer can read, and a guest sees only
 * the scoped nodes.
 */
describe('SHARE-SCOPE: a share cannot leak nodes the sharer cannot see', () => {
  const policy = new PolicyService();
  const sharer: Principal = { accountId: 'u1', workspaceId: 'w', role: 'member' };
  const nodes: NodeRef[] = [
    { id: 'a', workspaceId: 'w' },
    { id: 'b', workspaceId: 'w' },
    { id: 'c', workspaceId: 'OTHER' }, // sharer cannot read this
  ];

  it('forShare excludes nodes the sharer cannot read', () => {
    const scope = ShareScope.forShare(sharer, policy, nodes);
    expect(scope.has('a')).toBe(true);
    expect(scope.has('b')).toBe(true);
    expect(scope.has('c')).toBe(false);
    expect(scope.size).toBe(2);
  });

  it('a guest sees only in-scope nodes', () => {
    const scope = ShareScope.forShare(sharer, policy, nodes);
    const guest: Principal = { accountId: 'g', workspaceId: 'w', role: 'guest' };
    expect(policy.canReadNode(guest, { id: 'a', workspaceId: 'w' }, scope)).toBe(true);
    expect(policy.canReadNode(guest, { id: 'c', workspaceId: 'w' }, scope)).toBe(false);
    expect(scope.filterVisible([{ id: 'a' }, { id: 'c' }, { id: 'z' }])).toEqual([{ id: 'a' }]);
  });
});
