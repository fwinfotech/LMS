import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';
import { buildPaginationMeta, type PaginationMeta } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { makeDepartment } from '../domain/department';
import {
  DepartmentNotEmptyError,
  HandleTakenError,
  OrganizationNotFoundError,
} from '../domain/errors';
import { Handle } from '../domain/handle';
import type { DepartmentRepository, PolicyRepository, TenantRepository } from '../domain/ports';
import { type Branding, Tenant, type TenantStatus } from '../domain/tenant';
import { DEPARTMENT_REPOSITORY, POLICY_REPOSITORY, TENANT_REPOSITORY } from '../tenants.tokens';
import type { CreateOrgInput, DepartmentView, OrgView, UpdateProfileInput } from './dto';
import { defaultPolicies, validatePolicy } from './policy-catalog';

const toOrgView = (t: ReturnType<Tenant['snapshot']>): OrgView => ({
  id: t.id,
  handle: t.handle,
  name: t.name,
  status: t.status,
  contactEmail: t.contactEmail ?? null,
  defaultLocale: t.defaultLocale,
  defaultTimezone: t.defaultTimezone,
  branding: t.branding,
});

/** Tenancy use cases (Art. III/V). Pure orchestration over ports — no HTTP/SQL/Redis here. */
@Injectable()
export class TenantService {
  constructor(
    @Inject(TENANT_REPOSITORY) private readonly tenants: TenantRepository,
    @Inject(DEPARTMENT_REPOSITORY) private readonly departments: DepartmentRepository,
    @Inject(POLICY_REPOSITORY) private readonly policies: PolicyRepository,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async createOrganization(input: CreateOrgInput): Promise<OrgView> {
    const handle = Handle.create(input.handle).value;
    if (await this.tenants.findByHandle(handle)) throw new HandleTakenError();
    const tenant = Tenant.create({
      id: this.ids.uuid(),
      handle,
      name: input.name,
      ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail } : {}),
      occurredAt: this.clock.now(),
    });
    await this.tenants.create(tenant);
    return toOrgView(tenant.snapshot());
  }

  async getOrganization(id: string): Promise<OrgView> {
    const tenant = await this.tenants.findById(id);
    if (!tenant) throw new OrganizationNotFoundError();
    return toOrgView(tenant.snapshot());
  }

  async listOrganizations(
    page: number,
    limit: number,
  ): Promise<{ items: OrgView[]; meta: PaginationMeta }> {
    const { items, total } = await this.tenants.list({ page, limit });
    return {
      items: items.map((t) => toOrgView(t.snapshot())),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async updateProfile(id: string, input: UpdateProfileInput): Promise<OrgView> {
    const tenant = await this.requireTenant(id);
    tenant.updateProfile(input);
    await this.tenants.save(tenant);
    return toOrgView(tenant.snapshot());
  }

  async updateBranding(id: string, branding: Branding): Promise<OrgView> {
    const tenant = await this.requireTenant(id);
    tenant.updateBranding(branding);
    await this.tenants.save(tenant);
    return toOrgView(tenant.snapshot());
  }

  async changeStatus(id: string, status: TenantStatus): Promise<OrgView> {
    const tenant = await this.requireTenant(id);
    tenant.changeStatus(status, this.clock.now());
    await this.tenants.save(tenant);
    return toOrgView(tenant.snapshot());
  }

  async createDepartment(
    tenantId: string,
    name: string,
    parentId: string | null,
  ): Promise<DepartmentView> {
    await this.requireTenant(tenantId);
    if (parentId !== null && !(await this.departments.findById(tenantId, parentId))) {
      throw new OrganizationNotFoundError();
    }
    const dept = makeDepartment({ id: this.ids.uuid(), tenantId, name, parentId });
    await this.departments.create(dept);
    return { id: dept.id, name: dept.name, parentId: dept.parentId };
  }

  async listDepartments(tenantId: string): Promise<DepartmentView[]> {
    const rows = await this.departments.listByTenant(tenantId);
    return rows.map((d) => ({ id: d.id, name: d.name, parentId: d.parentId }));
  }

  async removeDepartment(tenantId: string, id: string): Promise<void> {
    const dept = await this.departments.findById(tenantId, id);
    if (!dept) throw new OrganizationNotFoundError();
    if ((await this.departments.childCount(tenantId, id)) > 0) throw new DepartmentNotEmptyError();
    await this.departments.softDelete(tenantId, id);
  }

  async getPolicies(tenantId: string): Promise<Record<string, string>> {
    return { ...defaultPolicies(), ...(await this.policies.getAll(tenantId)) };
  }

  async setPolicy(tenantId: string, key: string, value: string): Promise<Record<string, string>> {
    validatePolicy(key, value);
    await this.policies.set(tenantId, key, value);
    return this.getPolicies(tenantId);
  }

  private async requireTenant(id: string): Promise<Tenant> {
    const tenant = await this.tenants.findById(id);
    if (!tenant) throw new OrganizationNotFoundError();
    return tenant;
  }
}
