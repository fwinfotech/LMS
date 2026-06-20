import { Injectable } from '@nestjs/common';

import { TenantService } from '../../tenants/application/tenant.service';
import type { SignInPolicyReaderPort } from '../domain/ports';

/**
 * Resolves the org sign-in policy values from the 006 POLICY_CATALOG (040 FR-011/012/013/015). Delegates
 * to 006's `TenantService.getPolicies`, which merges catalog defaults with any per-org overrides — so the
 * new `ssoRequired`/`mfaRequired`/`permittedSocial`/`jitEmailDomains`/grace-window keys resolve to their
 * defaults until an admin opts in (no behaviour change for existing orgs).
 */
@Injectable()
export class SignInPolicyReaderAdapter implements SignInPolicyReaderPort {
  constructor(private readonly tenants: TenantService) {}

  async resolve(tenantId: string): Promise<Readonly<Record<string, string>>> {
    return this.tenants.getPolicies(tenantId);
  }
}
