import { describe, expect, it } from 'vitest';

import { type NodeRef, PolicyService, type Principal } from './policy';

const policy = new PolicyService();

const principal = (role: Principal['role'], accountId = 'u1', workspaceId = 'ws1'): Principal => ({
  accountId,
  workspaceId,
  role,
});

const node = (overrides: Partial<NodeRef> = {}): NodeRef => ({
  id: 'n1',
  workspaceId: 'ws1',
  ownerId: 'u1',
  ...overrides,
});

describe('PolicyService target-scoped gates (058)', () => {
  describe('assertCanModifyTarget (presign/finalize gate)', () => {
    it('allows a member who can modify the target', () => {
      expect(() => policy.assertCanModifyTarget(principal('member'), node({ ownerId: 'u1' }))).not.toThrow();
    });

    it('allows an admin on any target (ownership-independent)', () => {
      expect(() =>
        policy.assertCanModifyTarget(principal('org_admin'), node({ ownerId: 'someone-else' })),
      ).not.toThrow();
    });

    it('rejects a guest (cannot attach)', () => {
      expect(() => policy.assertCanModifyTarget(principal('guest'), node())).toThrow(/may not attach/);
    });

    it('rejects a member who does not own and is not admin', () => {
      expect(() =>
        policy.assertCanModifyTarget(principal('member', 'u2'), node({ ownerId: 'u1' })),
      ).toThrow(/may not modify/);
    });

    it('rejects across a workspace boundary', () => {
      expect(() =>
        policy.assertCanModifyTarget(principal('org_admin', 'u1', 'wsA'), node({ workspaceId: 'wsB' })),
      ).toThrow();
    });
  });

  describe('assertCanReadTarget (download/list gate)', () => {
    it('allows a member to read', () => {
      expect(() => policy.assertCanReadTarget(principal('member'), node())).not.toThrow();
    });

    it('rejects a guest without an explicit readable scope', () => {
      expect(() => policy.assertCanReadTarget(principal('guest'), node())).toThrow();
    });

    it('rejects across a workspace boundary', () => {
      expect(() =>
        policy.assertCanReadTarget(principal('member', 'u1', 'wsA'), node({ workspaceId: 'wsB' })),
      ).toThrow();
    });
  });

  describe('canModifyNode for ownership-gated removal', () => {
    it('the uploader (owner) may remove their attachment', () => {
      expect(policy.canModifyNode(principal('member', 'u1'), node({ ownerId: 'u1' }))).toBe(true);
    });

    it('a non-owner member may NOT remove another member attachment', () => {
      expect(policy.canModifyNode(principal('member', 'u2'), node({ ownerId: 'u1' }))).toBe(false);
    });

    it('an admin/owner may remove any attachment', () => {
      expect(policy.canModifyNode(principal('org_admin', 'u2'), node({ ownerId: 'u1' }))).toBe(true);
      expect(policy.canModifyNode(principal('org_owner', 'u2'), node({ ownerId: 'u1' }))).toBe(true);
    });
  });
});
