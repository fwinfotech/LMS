import { describe, expect, it } from 'vitest';

import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { RegistryProviderProbe } from './infrastructure/registry-provider-probe';

describe('RegistryProviderProbe over the 008 EntitlementRegistry (035)', () => {
  it('reports no provider until a resolver is registered, then delegates to it (as 029 does)', async () => {
    const registry = new EntitlementRegistry();
    const probe = new RegistryProviderProbe(registry);

    expect(probe.hasProvider()).toBe(false);
    // The default-allow registry still answers true while no resolver is present (008 behavior).
    expect(await registry.isAllowed('t', 'a', 'c')).toBe(true);

    // 029-style registration at module init.
    registry.register(async (_t, _a, resource) => resource === 'granted');
    expect(probe.hasProvider()).toBe(true);
    expect(await probe.isAllowed('t', 'a', 'granted')).toBe(true);
    expect(await probe.isAllowed('t', 'a', 'denied')).toBe(false);
  });
});
