import { Injectable } from '@nestjs/common';

import { EntitlementRegistry } from '../../auth/application/entitlement.registry';
import type { ProviderProbe } from '../domain/ports';

/**
 * Backs the guard's provider check with the 008 `EntitlementRegistry` (035). `hasProvider()` reports
 * whether a real resolver was registered (029 does this at `onModuleInit`); `isAllowed(...)` delegates to
 * that resolver. Never imports billing — it talks only to the registry, so dependencies point inward
 * (Art. XII) and 029's already-built paywall behavior is preserved untouched.
 */
@Injectable()
export class RegistryProviderProbe implements ProviderProbe {
  constructor(private readonly registry: EntitlementRegistry) {}

  hasProvider(): boolean {
    return this.registry.hasProvider();
  }

  isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean> {
    return this.registry.isAllowed(tenantId, accountId, resource);
  }
}
