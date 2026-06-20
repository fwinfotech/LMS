import { describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { SupportPolicy } from './support.policy';

const policy = new SupportPolicy();

const learner = (over: Partial<Principal> = {}): Principal => ({
  accountId: 'learner-1',
  tenantId: 'tenant-a',
  role: 'learner',
  ...over,
});
const admin = (over: Partial<Principal> = {}): Principal => ({
  accountId: 'admin-1',
  tenantId: 'tenant-a',
  role: 'org_admin',
  ...over,
});

describe('SupportPolicy.canStaff', () => {
  it('allows org_admin in own org, refuses learner', () => {
    expect(policy.canStaff(admin(), 'tenant-a')).toBe(true);
    expect(policy.canStaff(learner(), 'tenant-a')).toBe(false);
  });

  it('allows super_admin anywhere, refuses org_admin cross-tenant', () => {
    expect(
      policy.canStaff({ accountId: 's', tenantId: 'tenant-x', role: 'super_admin' }, 'tenant-a'),
    ).toBe(true);
    expect(policy.canStaff(admin(), 'tenant-b')).toBe(false);
  });
});

describe('SupportPolicy.canViewTicket', () => {
  const ticket = { tenantId: 'tenant-a', requesterId: 'learner-1' };

  it('lets the requester view their own ticket', () => {
    expect(policy.canViewTicket(learner(), ticket)).toBe(true);
  });

  it('refuses a different non-staff member (REQUESTER-SCOPED-TICKET-ACCESS)', () => {
    expect(policy.canViewTicket(learner({ accountId: 'learner-2' }), ticket)).toBe(false);
  });

  it('lets staff view any ticket in their org', () => {
    expect(policy.canViewTicket(admin(), ticket)).toBe(true);
  });

  it('refuses any actor from another tenant, even staff', () => {
    expect(policy.canViewTicket(admin({ tenantId: 'tenant-b' }), ticket)).toBe(false);
    expect(policy.canViewTicket(learner({ tenantId: 'tenant-b' }), ticket)).toBe(false);
  });
});
