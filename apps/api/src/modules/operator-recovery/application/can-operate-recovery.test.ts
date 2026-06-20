import { describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';

const policy = new PolicyService();
const principal = (role: Principal['role'], accountId = 'a1', tenantId = 't1'): Principal => ({
  accountId,
  tenantId,
  role,
});

describe('PolicyService.canOperateRecovery (FR-014, fail-closed)', () => {
  it('allows super_admin regardless of grant', () => {
    expect(policy.canOperateRecovery(principal('super_admin'), false)).toBe(true);
    expect(policy.canOperateRecovery(principal('super_admin'), true)).toBe(true);
  });

  it('allows a non-super_admin account that holds a live grant', () => {
    expect(policy.canOperateRecovery(principal('org_admin'), true)).toBe(true);
    expect(policy.canOperateRecovery(principal('instructor'), true)).toBe(true);
    expect(policy.canOperateRecovery(principal('learner'), true)).toBe(true);
  });

  it('REFUSES org_admin without a grant (the spec forbids org-admin-by-default)', () => {
    expect(policy.canOperateRecovery(principal('org_admin'), false)).toBe(false);
    expect(policy.canOperateRecovery(principal('org_owner'), false)).toBe(false);
  });

  it('REFUSES every ordinary role without a grant (fail-closed)', () => {
    expect(policy.canOperateRecovery(principal('instructor'), false)).toBe(false);
    expect(policy.canOperateRecovery(principal('learner'), false)).toBe(false);
  });
});
