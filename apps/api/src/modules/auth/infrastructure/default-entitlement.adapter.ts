import { Injectable } from '@nestjs/common';

import { EntitlementRegistry } from '../application/entitlement.registry';
import type { EntitlementPort } from '../domain/ports';

/**
 * Entitlement check (FR-015). Delegates to whatever resolver billing (029) registered; when none is
 * registered the registry is default-allow, preserving the 008/015 free-access behavior.
 */
@Injectable()
export class DefaultEntitlementAdapter implements EntitlementPort {
  constructor(private readonly registry: EntitlementRegistry) {}

  async isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean> {
    return this.registry.isAllowed(tenantId, accountId, resource);
  }
}
