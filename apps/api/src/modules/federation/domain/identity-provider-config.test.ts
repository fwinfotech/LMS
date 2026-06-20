import { describe, expect, it } from 'vitest';

import { ProviderNotFoundError } from './errors';
import { IdentityProviderConfig } from './identity-provider-config';

const now = new Date('2026-06-20T00:00:00Z');
const make = () =>
  IdentityProviderConfig.configure({
    id: 'p1',
    tenantId: 't1',
    kind: 'oidc',
    displayName: 'Acme SSO',
    configCiphertext: Buffer.from('sealed'),
    occurredAt: now,
  });

describe('IdentityProviderConfig (040 FR-001/002)', () => {
  it('configures disabled by default and emits IdentityProviderConfigured', () => {
    const c = make();
    expect(c.enabled).toBe(false);
    const events = c.pullEvents();
    expect(events.map((e) => e.name)).toContain('IdentityProviderConfigured');
    expect(c.tenantId).toBe('t1');
  });

  it('assertEnabled refuses a disabled provider', () => {
    const c = make();
    expect(() => c.assertEnabled()).toThrow(ProviderNotFoundError);
    c.enable(now);
    expect(() => c.assertEnabled()).not.toThrow();
  });

  it('assertEnabled refuses a soft-deleted provider even if it was enabled', () => {
    const c = make();
    c.enable(now);
    c.softDelete(now);
    expect(() => c.assertEnabled()).toThrow(ProviderNotFoundError);
  });

  it('updateMatching mutates JIT mode + domains + matchClaim', () => {
    const c = make();
    c.updateMatching({ jitMode: 'any', jitEmailDomains: ['x.com'], matchClaim: 'subject' }, now);
    const snap = c.snapshot();
    expect(snap.jitMode).toBe('any');
    expect(snap.jitEmailDomains).toEqual(['x.com']);
    expect(snap.matchClaim).toBe('subject');
  });

  it('enable/disable are idempotent transitions', () => {
    const c = make();
    c.enable(now);
    c.enable(now);
    expect(c.enabled).toBe(true);
    c.disable(now);
    c.disable(now);
    expect(c.enabled).toBe(false);
  });
});
