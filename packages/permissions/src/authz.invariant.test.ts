import { ForbiddenError } from '@novaflow/shared-kernel';
import { describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from './policy';
import type { Role } from './roles';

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
});
