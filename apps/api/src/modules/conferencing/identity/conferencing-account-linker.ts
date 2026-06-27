import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';

import { ProductProvisionerRegistry } from '../../identity/product-provisioner.registry';
import { PRISMA } from '../database/database.module';

/**
 * 091 (identity unification): the conferencing-side adapter onto the cross-product provisioner port. When a
 * VideoMeet account is created/looked-up (signup, SCIM, SSO), this ensures a same-tenant canonical LMS
 * account + a `product_account_link` exists for it — so a VmAccount can't drift without an LMS identity.
 *
 * BEST-EFFORT by design: `link()` never throws. A provisioning failure must not break signup/SCIM/SSO, and
 * any gap is healed on the user's next LMS sign-in by the 088 auto-link hook. The tenant is resolved from the
 * org's `tenantId` (null → the bootstrap tenant, resolved inside the identity adapter).
 */
@Injectable()
export class ConferencingAccountLinker {
  constructor(
    private readonly provisioners: ProductProvisionerRegistry,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  async link(params: { email: string; accountId: string; organizationId?: string | null }): Promise<void> {
    const provisioner = this.provisioners.get();
    if (!provisioner) return; // identity module not loaded (e.g. a standalone test harness) — no-op
    try {
      let tenantId: string | null = null;
      if (params.organizationId) {
        const org = await this.prisma.organization.findUnique({
          where: { id: params.organizationId },
          select: { tenantId: true },
        });
        tenantId = org?.tenantId ?? null;
      }
      await provisioner.ensureLinkedProductAccount({
        tenantId,
        email: params.email,
        provider: 'conferencing',
        providerAccountId: params.accountId,
      });
    } catch {
      /* best-effort: never break the product provisioning flow */
    }
  }
}
