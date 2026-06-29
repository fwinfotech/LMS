import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAuthBridge } from '../../auth/auth-bridge';
import { getConfig, resetConfig } from '../config';
import { wiredIndexFetcher } from './offline-fetchers';

function makeToken(claims: Record<string, unknown>): string {
  const b64url = (o: unknown): string =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64url({ alg: 'HS256' })}.${b64url(claims)}.sig`;
}

afterEach(() => {
  resetConfig();
  vi.unstubAllGlobals();
});

/**
 * Wiring invariants for authenticated offline access. The original bug starved offline-index/completion
 * requests of their bearer (the providers received `() => null`); these pin that a real token getter
 * propagates, and that the org id always comes from the token rather than the bootstrap constant.
 */
describe('offline auth invariants', () => {
  it('AUTHED-OFFLINE-FETCH: the wired offline-index request carries the bearer when authed', async () => {
    const seen: { url: string; auth: string | undefined }[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seen.push({ url, auth: headers['Authorization'] });
      return new Response(JSON.stringify({ data: { lessonId: 'l', courseId: 'c', items: [] } }), {
        status: 200,
      });
    });

    await wiredIndexFetcher(() => 'tok-9')('c', 'l');

    expect(seen[0]?.auth).toBe('Bearer tok-9');
    expect(seen[0]?.url).toBe(`${getConfig().apiBaseUrl}/courses/c/lessons/l/offline-index`);
  });

  it('AUTHED-OFFLINE-FETCH: no Authorization header is sent when signed out', async () => {
    const seen: (string | undefined)[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seen.push(headers['Authorization']);
      return new Response(JSON.stringify({ data: {} }), { status: 200 });
    });

    await wiredIndexFetcher(() => null)('c', 'l');

    expect(seen[0]).toBeUndefined();
  });

  it('ORG-FROM-TOKEN: the client auth bridge sends the token tenant, not the login bootstrap org', () => {
    const realTenant = 'org-from-jwt-xyz';
    const bridge = createAuthBridge({ getAccessToken: () => makeToken({ tenantId: realTenant }) });
    expect(bridge.getOrgId?.()).toBe(realTenant);
    expect(bridge.getOrgId?.()).not.toBe(getConfig().loginOrgId);
  });
});
