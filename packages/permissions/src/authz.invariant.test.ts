import { ForbiddenError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { canAssignRole, PolicyService, type Principal } from './policy';
import { type Action, can, MIN_ROLE, type Role, ROLE_ORDER } from './roles';

const P = (role: Role, accountId = 'u1', workspaceId = 'w'): Principal => ({
  accountId,
  workspaceId,
  role,
});

/**
 * AUTHZ (Art. III, GATE): a lower role can never perform a higher-privileged action; node
 * modification respects ownership; and access never crosses workspaces — for any role.
 */
describe('AUTHZ: role hierarchy + ownership are enforced', () => {
  const policy = new PolicyService();

  it('guests cannot write; members can', () => {
    expect(() => policy.assertCan(P('guest'), 'node:create')).toThrow(ForbiddenError);
    expect(() => policy.assertCan(P('member'), 'node:create')).not.toThrow();
  });

  it('members cannot manage members/roles/workspace; admins/owners can', () => {
    expect(() => policy.assertCan(P('member'), 'member:manage')).toThrow(ForbiddenError);
    expect(() => policy.assertCan(P('org_admin'), 'member:manage')).not.toThrow();
    expect(() => policy.assertCan(P('org_admin'), 'workspace:manage')).toThrow(ForbiddenError);
    expect(() => policy.assertCan(P('org_owner'), 'workspace:manage')).not.toThrow();
  });

  it('ownership: a member modifies only their own node; an admin modifies any', () => {
    const node = { id: 'n', workspaceId: 'w', ownerId: 'u1' };
    expect(policy.canModifyNode(P('member', 'u1'), node)).toBe(true);
    expect(policy.canModifyNode(P('member', 'u2'), node)).toBe(false);
    expect(policy.canModifyNode(P('org_admin', 'u2'), node)).toBe(true);
    expect(policy.canModifyNode(P('guest', 'u1'), node)).toBe(false);
  });

  // 056 US1 (FR-003/FR-004/FR-006): ownership-hole closure at the policy layer. A non-creator,
  // non-admin member cannot modify another member's node; the creator and org_admin can; and a node
  // with NO recorded creator (backfill-null) is workspace-administered — org_admin+ only, never
  // member-open.
  it('OWNERSHIP-HOLE-CLOSURE: non-creator member denied; creator + org_admin allowed', () => {
    const owned = { id: 'n', workspaceId: 'w', ownerId: 'creator' };
    expect(policy.canModifyNode(P('member', 'creator'), owned)).toBe(true); // creator
    expect(policy.canModifyNode(P('member', 'other'), owned)).toBe(false); // non-creator member
    expect(policy.canModifyNode(P('org_admin', 'other'), owned)).toBe(true); // admin override
    expect(() => policy.assertCanModifyNode(P('member', 'other'), owned)).toThrow(ForbiddenError);
    expect(() => policy.assertCanModifyNode(P('member', 'creator'), owned)).not.toThrow();
  });

  it('OWNERSHIP-HOLE-CLOSURE: a backfill-null node is workspace-administered (org_admin+ only)', () => {
    const orphan = { id: 'n', workspaceId: 'w', ownerId: null };
    // No member (even formerly the "any member edits any node" hole) may modify a creatorless node.
    expect(policy.canModifyNode(P('member', 'm1'), orphan)).toBe(false);
    expect(policy.canModifyNode(P('member', 'm2'), orphan)).toBe(false);
    // Only org_admin and above may.
    expect(policy.canModifyNode(P('org_admin', 'm1'), orphan)).toBe(true);
    expect(policy.canModifyNode(P('org_owner', 'm1'), orphan)).toBe(true);
  });

  it('access never crosses workspaces, even for super_admin', () => {
    const foreign = { id: 'n', workspaceId: 'OTHER', ownerId: 'u1' };
    expect(policy.canReadNode(P('super_admin', 'u1', 'w'), foreign)).toBe(false);
    expect(policy.canModifyNode(P('super_admin', 'u1', 'w'), foreign)).toBe(false);
  });

  // 040: edge reads sit at the lowest read tier; edge writes stay member-gated (no regression).
  it('edge:read is allowed from guest up; edge:create stays member-gated', () => {
    for (const role of ['guest', 'member', 'org_admin', 'org_owner', 'super_admin'] as const) {
      expect(() => policy.assertCan(P(role), 'edge:read')).not.toThrow();
    }
    expect(() => policy.assertCan(P('guest'), 'edge:create')).toThrow(ForbiddenError);
    expect(() => policy.assertCan(P('member'), 'edge:create')).not.toThrow();
  });

  // 041 INV-NO-ESCALATION: for EVERY (role, action) the resolved ability matches MIN_ROLE exactly,
  // and a role below the minimum can never perform the action (SC-007).
  it('INV-NO-ESCALATION: ability matches MIN_ROLE for every (role, action)', () => {
    const actions = Object.keys(MIN_ROLE) as Action[];
    for (const role of ROLE_ORDER as readonly Role[]) {
      for (const action of actions) {
        const expected = ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(MIN_ROLE[action]);
        expect(can(role, action)).toBe(expected);
        expect(policy.can(P(role), action)).toBe(expected);
      }
    }
  });

  // 041 INV-LAST-OWNER (policy layer, FR-021): an actor may never assign a role above their own
  // authority — so an admin cannot mint an owner, the building block that keeps the last owner safe.
  it('INV-LAST-OWNER (policy): no actor can grant a role above their own', () => {
    for (const actor of ROLE_ORDER as readonly Role[]) {
      for (const target of ROLE_ORDER as readonly Role[]) {
        const allowed = ROLE_ORDER.indexOf(target) <= ROLE_ORDER.indexOf(actor);
        expect(canAssignRole(actor, target)).toBe(allowed);
      }
    }
    // Concretely: an admin can never assign org_owner.
    expect(canAssignRole('org_admin', 'org_owner')).toBe(false);
  });

  // 057 (Art. III, FR-019/FR-026/FR-036): every new compliance Action requires its minimum role, and a
  // role one step below the minimum can never perform it (no escalation). SSO/SCIM config + DSAR export
  // sit at org_admin; irreversible erasure + retention/legal-hold lifecycle sit at org_owner.
  it('INV-COMPLIANCE-AUTHORITY: each 057 action requires its min role; a lower role is denied', () => {
    const expectations: Array<{ action: Action; min: Role }> = [
      { action: 'sso:manage', min: 'org_admin' },
      { action: 'scim:manage', min: 'org_admin' },
      { action: 'dsar:export', min: 'org_admin' },
      { action: 'data:erase', min: 'org_owner' },
      { action: 'retention:manage', min: 'org_owner' },
      { action: 'hold:manage', min: 'org_owner' },
    ];
    for (const { action, min } of expectations) {
      expect(MIN_ROLE[action]).toBe(min);
      // The minimum role (and above) may; everything strictly below is denied.
      for (const role of ROLE_ORDER as readonly Role[]) {
        const allowed = ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(min);
        expect(can(role, action)).toBe(allowed);
        if (allowed) expect(() => policy.assertCan(P(role), action)).not.toThrow();
        else expect(() => policy.assertCan(P(role), action)).toThrow(ForbiddenError);
      }
    }
    // Concretely: a member can never erase, nor configure SSO; an admin can never erase.
    expect(can('member', 'data:erase')).toBe(false);
    expect(can('member', 'sso:manage')).toBe(false);
    expect(can('org_admin', 'data:erase')).toBe(false);
    expect(can('org_admin', 'sso:manage')).toBe(true);
  });
});
