import { describe, expect, it, vi } from 'vitest';

import { type AuthBridge, type FetchLike, makeAuthFetch } from './index.js';

const req = (url = 'https://api.test/v1/courses') => new Request(url, { method: 'GET' });
const res = (status: number): Response => new Response(null, { status });

/** A base fetch that records the Authorization/X-Org-Id headers it received and returns scripted statuses. */
function recordingFetch(statuses: number[]): {
  fetch: FetchLike;
  auths: (string | null)[];
  orgs: (string | null)[];
  calls: () => number;
} {
  const auths: (string | null)[] = [];
  const orgs: (string | null)[] = [];
  let i = 0;
  const fetch: FetchLike = (request) => {
    auths.push(request.headers.get('Authorization'));
    orgs.push(request.headers.get('X-Org-Id'));
    const status = statuses[Math.min(i, statuses.length - 1)] ?? 200;
    i += 1;
    return Promise.resolve(res(status));
  };
  return { fetch, auths, orgs, calls: () => i };
}

describe('makeAuthFetch', () => {
  it('attaches the bearer token when present', async () => {
    const base = recordingFetch([200]);
    const auth: AuthBridge = { getAccessToken: () => 'abc' };
    await makeAuthFetch(base.fetch, auth)(req());
    expect(base.auths).toEqual(['Bearer abc']);
  });

  it('omits Authorization when signed out (token null)', async () => {
    const base = recordingFetch([200]);
    const auth: AuthBridge = { getAccessToken: () => null };
    await makeAuthFetch(base.fetch, auth)(req());
    expect(base.auths).toEqual([null]);
  });

  it('attaches X-Org-Id when the bridge provides one', async () => {
    const base = recordingFetch([200]);
    const auth: AuthBridge = { getAccessToken: () => 'abc', getOrgId: () => 'org-9' };
    await makeAuthFetch(base.fetch, auth)(req());
    expect(base.orgs).toEqual(['org-9']);
  });

  it('refreshes once and retries with the new token on 401', async () => {
    const base = recordingFetch([401, 200]);
    let token = 'stale';
    const refresh = vi.fn(() => {
      token = 'fresh';
      return Promise.resolve(true);
    });
    const auth: AuthBridge = { getAccessToken: () => token, refresh };

    const out = await makeAuthFetch(base.fetch, auth)(req());

    expect(out.status).toBe(200);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(base.calls()).toBe(2);
    expect(base.auths).toEqual(['Bearer stale', 'Bearer fresh']);
  });

  it('does not retry when refresh fails', async () => {
    const base = recordingFetch([401, 200]);
    const refresh = vi.fn(() => Promise.resolve(false));
    const auth: AuthBridge = { getAccessToken: () => 'x', refresh };

    const out = await makeAuthFetch(base.fetch, auth)(req());

    expect(out.status).toBe(401);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(base.calls()).toBe(1);
  });

  it('does not refresh when there is no refresh function', async () => {
    const base = recordingFetch([401]);
    const auth: AuthBridge = { getAccessToken: () => 'x' };
    const out = await makeAuthFetch(base.fetch, auth)(req());
    expect(out.status).toBe(401);
    expect(base.calls()).toBe(1);
  });

  it('does not refresh on a non-401 response', async () => {
    const base = recordingFetch([500]);
    const refresh = vi.fn(() => Promise.resolve(true));
    const auth: AuthBridge = { getAccessToken: () => 'x', refresh };
    await makeAuthFetch(base.fetch, auth)(req());
    expect(refresh).not.toHaveBeenCalled();
  });
});
