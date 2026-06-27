import { describe, expect, it } from 'vitest';

import { ProviderResolverRegistry } from './provider-resolver.registry';

describe('ProviderResolverRegistry', () => {
  it('registers a provider resolver and resolves through it', async () => {
    const r = new ProviderResolverRegistry();
    r.register('conferencing', async (id) => (id === 'known' ? { email: 'a@x.io' } : null));
    expect(r.available()).toEqual(['conferencing']);
    expect(await r.get('conferencing')!('known')).toEqual({ email: 'a@x.io' });
    expect(await r.get('conferencing')!('missing')).toBeNull();
    expect(r.get('workspace')).toBeUndefined();
  });

  it('rejects a duplicate registration for the same provider (single owner)', () => {
    const r = new ProviderResolverRegistry();
    r.register('conferencing', async () => null);
    expect(() => r.register('conferencing', async () => null)).toThrow(/already registered/i);
  });
});
