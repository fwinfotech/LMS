import { ForbiddenError } from '@repo/shared-kernel';
import { describe, expect, it, vi } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import type { TenantService } from '../application/tenant.service';
import { OrganizationsController } from './organizations.controller';

const superAdmin: Principal = { accountId: 'a', tenantId: 'org-a', role: 'super_admin' };
const orgAdminA: Principal = { accountId: 'b', tenantId: 'org-a', role: 'org_admin' };
const learnerA: Principal = { accountId: 'c', tenantId: 'org-a', role: 'learner' };

function make() {
  const service = {
    createOrganization: vi.fn().mockResolvedValue({ id: 'org-x' }),
    changeStatus: vi.fn().mockResolvedValue({}),
    updateProfile: vi.fn().mockResolvedValue({}),
    getOrganization: vi.fn().mockResolvedValue({}),
  } as unknown as TenantService;
  return { controller: new OrganizationsController(service, new PolicyService()), service };
}

/**
 * Proves the C1 fix: the previously-unauthenticated tenant-admin surface now enforces authority per route.
 * (HTTP 401-for-no-token is proven by the JwtAuthGuard + the lms-auth-default-deny invariant; here we
 * prove the per-route authorization the controller adds on top.)
 */
describe('OrganizationsController authorization (review C1)', () => {
  it('platform action (create) requires super_admin', () => {
    const { controller, service } = make();
    expect(() => controller.create(orgAdminA, { name: 'X' } as never)).toThrow(ForbiddenError);
    void controller.create(superAdmin, { name: 'X' } as never);
    expect(service.createOrganization).toHaveBeenCalledOnce();
  });

  it('platform action (suspend) is denied to org admins', () => {
    const { controller } = make();
    expect(() => controller.suspend(orgAdminA, 'org-a')).toThrow(ForbiddenError);
  });

  it('org write (update) allows that org admin, denies learners and cross-org admins', () => {
    const { controller, service } = make();
    expect(() => controller.update(learnerA, 'org-a', {} as never)).toThrow(ForbiddenError);
    expect(() => controller.update(orgAdminA, 'org-b', {} as never)).toThrow(ForbiddenError);
    void controller.update(orgAdminA, 'org-a', {} as never);
    expect(service.updateProfile).toHaveBeenCalledOnce();
  });

  it('org read (get) allows a member of that org, denies an outsider', () => {
    const { controller, service } = make();
    expect(() => controller.get(learnerA, 'org-b')).toThrow(ForbiddenError);
    void controller.get(learnerA, 'org-a');
    expect(service.getOrganization).toHaveBeenCalledOnce();
  });
});
