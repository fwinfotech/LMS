import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@repo/novaflow-database';

import { ProductProvisionerRegistry } from '../../identity/product-provisioner.registry';
import { NOVAFLOW_POOL } from '../workspace.tokens';

/**
 * 092 (identity unification): the workspace-side adapter onto the cross-product provisioner port. When a
 * NovaFlow account is created (register, invite-accept, SCIM, SSO), this ensures a same-tenant canonical LMS
 * account + a `product_account_link` exists — so a novaflow account can't drift without an LMS identity.
 *
 * BEST-EFFORT: `link()` never throws — a provisioning failure must not break the workspace flow; a gap heals
 * on the user's next LMS sign-in (088). The tenant is the workspace's `tenant_id` (null → bootstrap, resolved
 * inside the identity adapter).
 */
@Injectable()
export class WorkspaceAccountLinker {
  constructor(
    // Explicit @Inject for BOTH params — the mixed @Inject(SYMBOL)+plain-class NestJS metadata quirk
    // (see WorkspaceIdentityLinkModule) leaves the plain class param undefined otherwise.
    @Inject(ProductProvisionerRegistry) private readonly provisioners: ProductProvisionerRegistry,
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
  ) {}

  async link(params: { email: string; accountId: string; workspaceId?: string | null }): Promise<void> {
    const provisioner = this.provisioners.get();
    if (!provisioner) return; // identity module not loaded — no-op
    try {
      let tenantId: string | null = null;
      if (params.workspaceId) {
        const { rows } = await this.pool.query<{ tenant_id: string | null }>(
          `SELECT tenant_id FROM workspaces WHERE id = $1`,
          [params.workspaceId],
        );
        tenantId = rows[0]?.tenant_id ?? null;
      }
      await provisioner.ensureLinkedProductAccount({
        tenantId,
        email: params.email,
        provider: 'workspace',
        providerAccountId: params.accountId,
      });
    } catch {
      /* best-effort: never break the workspace provisioning flow */
    }
  }
}
