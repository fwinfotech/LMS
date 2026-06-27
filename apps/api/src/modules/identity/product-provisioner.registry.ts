import { Injectable } from '@nestjs/common';

/**
 * 091 (identity unification): the deterministic bootstrap tenant. Used when a product account is provisioned
 * with no resolved LMS tenant (e.g. a VideoMeet org with a null `tenantId`, or a personal signup). A real
 * multi-tenant onboarding flow assigns real tenants; pre-release everything falls back here. `Account.tenantId`
 * has no FK, but the identity adapter upserts this Tenant row so the binding is real, not dangling.
 */
export const BOOTSTRAP_TENANT_ID = '00000000-0000-7000-8000-000000000001';
export const BOOTSTRAP_TENANT_SLUG = 'lumen-bootstrap';

/**
 * The cross-product provisioning port. Filled by the identity module at init (it owns the LMS Account +
 * linking) and consumed by each product (conferencing/workspace) so a product account creation can ensure a
 * same-tenant canonical LMS account + link WITHOUT the product depending on the identity module. A null
 * `tenantId` resolves to the bootstrap tenant inside the adapter.
 */
export interface ProductProvisioner {
  ensureLinkedProductAccount(params: {
    tenantId?: string | null;
    email: string;
    provider: 'conferencing' | 'workspace';
    providerAccountId: string;
  }): Promise<{ lmsAccountId: string }>;
}

/** Decoupled registry (the `ProviderRegistryModule` precedent): identity registers the impl, products read it. */
@Injectable()
export class ProductProvisionerRegistry {
  private impl: ProductProvisioner | null = null;
  register(impl: ProductProvisioner): void {
    this.impl = impl;
  }
  get(): ProductProvisioner | null {
    return this.impl;
  }
}
