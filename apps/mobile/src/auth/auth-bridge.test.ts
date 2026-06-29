import { describe, expect, it, vi } from 'vitest';

import { createAuthBridge } from './auth-bridge';

function makeToken(claims: Record<string, unknown>): string {
  const b64url = (o: unknown): string =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64url({ alg: 'HS256' })}.${b64url(claims)}.sig`;
}

describe('createAuthBridge', () => {
  it('passes the access token through', () => {
    expect(createAuthBridge({ getAccessToken: () => 'tok' }).getAccessToken()).toBe('tok');
  });

  it('derives the org id from the current token claims', () => {
    const bridge = createAuthBridge({ getAccessToken: () => makeToken({ tenantId: 'org-42' }) });
    expect(bridge.getOrgId?.()).toBe('org-42');
  });

  it('org id is null when signed out', () => {
    expect(createAuthBridge({ getAccessToken: () => null }).getOrgId?.()).toBeNull();
  });

  it('wires the optional refresh callback', async () => {
    const refresh = vi.fn(() => Promise.resolve(true));
    const bridge = createAuthBridge({ getAccessToken: () => null, refresh });
    expect(await bridge.refresh?.()).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('omits refresh when not provided', () => {
    expect(createAuthBridge({ getAccessToken: () => null }).refresh).toBeUndefined();
  });
});
