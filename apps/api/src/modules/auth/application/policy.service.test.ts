import { describe, expect, it } from 'vitest';

import type { RoleName } from '../domain/role';
import { PolicyService, type Principal } from './policy.service';

const policy = new PolicyService();
const ORG_A = 'org-a';
const ORG_B = 'org-b';
const who = (role: RoleName, tenantId = ORG_A): Principal => ({ accountId: 'acc', tenantId, role });

describe('PolicyService — platform & organization authority (096 / review C1)', () => {
  describe('canAdministerPlatform — create/list-all/suspend/archive tenants', () => {
    it('allows super_admin only', () => {
      expect(policy.canAdministerPlatform(who('super_admin'))).toBe(true);
      for (const r of ['org_owner', 'org_admin', 'instructor', 'learner'] satisfies RoleName[]) {
        expect(policy.canAdministerPlatform(who(r))).toBe(false);
      }
    });
  });

  describe('canManageOrganization — org settings writes', () => {
    it('super_admin manages any org', () => {
      expect(policy.canManageOrganization(who('super_admin', ORG_B), ORG_A)).toBe(true);
    });
    it('org_admin / org_owner manage their own org only', () => {
      expect(policy.canManageOrganization(who('org_admin', ORG_A), ORG_A)).toBe(true);
      expect(policy.canManageOrganization(who('org_owner', ORG_A), ORG_A)).toBe(true);
      expect(policy.canManageOrganization(who('org_admin', ORG_A), ORG_B)).toBe(false);
    });
    it('instructor / learner cannot manage', () => {
      expect(policy.canManageOrganization(who('instructor', ORG_A), ORG_A)).toBe(false);
      expect(policy.canManageOrganization(who('learner', ORG_A), ORG_A)).toBe(false);
    });
  });

  describe('canViewOrganization — org reads', () => {
    it('super_admin views any org; any member views their own; outsiders denied', () => {
      expect(policy.canViewOrganization(who('super_admin', ORG_B), ORG_A)).toBe(true);
      expect(policy.canViewOrganization(who('learner', ORG_A), ORG_A)).toBe(true);
      expect(policy.canViewOrganization(who('org_admin', ORG_A), ORG_B)).toBe(false);
    });
  });
});
