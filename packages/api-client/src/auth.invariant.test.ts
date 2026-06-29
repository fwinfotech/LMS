import { describe, expect, it, vi } from 'vitest';

import { type AuthBridge, type FetchLike, makeAuthFetch } from './index.js';

const req = () => new Request('https://api.test/v1/me', { method: 'GET' });

/**
 * Safety invariants for the authenticated transport. These guard the three ways an auth wrapper
 * silently goes wrong: leaking/omitting credentials, and looping on a persistent 401.
 */
describe('api-client auth invariants', () => {
  it('AUTH-HEADER: a request carries the bearer iff a token is present', async () => {
    let token: string | null = 'live';
    const seen: (string | null)[] = [];
    const base: FetchLike = (r) => {
      seen.push(r.headers.get('Authorization'));
      return Promise.resolve(new Response(null, { status: 200 }));
    };
    const authed = makeAuthFetch(base, { getAccessToken: () => token });

    await authed(req()); // token present
    token = null;
    await authed(req()); // signed out

    expect(seen).toEqual(['Bearer live', null]);
  });

  it('NO-TOKEN-LEAK: once cleared, no later request ever sends Authorization', async () => {
    let token: string | null = 'secret';
    const seen: (string | null)[] = [];
    const base: FetchLike = (r) => {
      seen.push(r.headers.get('Authorization'));
      return Promise.resolve(new Response(null, { status: 200 }));
    };
    const authed = makeAuthFetch(base, { getAccessToken: () => token });

    await authed(req());
    token = null; // sign out
    await authed(req());
    await authed(req());

    expect(seen.filter((h) => h !== null)).toEqual(['Bearer secret']);
  });

  it('REFRESH-ONCE: a persistent 401 triggers exactly one refresh + one retry (never loops)', async () => {
    let calls = 0;
    const base: FetchLike = () => {
      calls += 1;
      return Promise.resolve(new Response(null, { status: 401 })); // ALWAYS 401
    };
    const refresh = vi.fn(() => Promise.resolve(true)); // refresh always "succeeds"
    const auth: AuthBridge = { getAccessToken: () => 'tok', refresh };

    const out = await makeAuthFetch(base, auth)(req());

    expect(out.status).toBe(401); // gives up after one retry
    expect(refresh).toHaveBeenCalledTimes(1); // exactly one refresh, no loop
    expect(calls).toBe(2); // original + exactly one retry
  });
});
