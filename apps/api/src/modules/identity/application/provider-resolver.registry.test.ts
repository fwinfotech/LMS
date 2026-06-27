import { describe, expect, it } from 'vitest';

import { ProviderResolverRegistry } from './provider-resolver.registry';

describe('ProviderResolverRegistry', () => {
  it('registers a provider resolver and resolves both ways (byId + byEmail)', async () => {
    const r = new ProviderResolverRegistry();
    r.register('conferencing', {
      byId: async (id) => (id === 'known' ? { email: 'a@x.io' } : null),
      byEmail: async (email) => (email === 'a@x.io' ? { id: 'known' } : null),
    });
    expect(r.available()).toEqual(['conferencing']);
    expect(await r.get('conferencing')!.byId('known')).toEqual({ email: 'a@x.io' });
    expect(await r.get('conferencing')!.byId('missing')).toBeNull();
    expect(await r.get('conferencing')!.byEmail('a@x.io')).toEqual({ id: 'known' });
    expect(await r.get('conferencing')!.byEmail('nobody@x.io')).toBeNull();
    expect(r.get('workspace')).toBeUndefined();
  });

  it('rejects a duplicate registration for the same provider (single owner)', () => {
    const r = new ProviderResolverRegistry();
    const stub = { byId: async () => null, byEmail: async () => null };
    r.register('conferencing', stub);
    expect(() => r.register('conferencing', stub)).toThrow(/already registered/i);
  });
});
