import { describe, expect, it } from 'vitest';

import { MemoryAuthProvider } from './auth';
import { NovaFlowClient } from './client';
import { errEnvelope, FakeTransport, ok } from './test-support';

/**
 * REFRESH-ONCE (frontend constitution Art. 2): a 401 triggers exactly one credential refresh and
 * exactly one retry — never a refresh storm and never an infinite loop. This is what keeps a stale
 * token from melting the auth endpoint or hanging the UI.
 */
describe('INVARIANT REFRESH-ONCE', () => {
  const base = (transport: FakeTransport, refreshCounter: { n: number }, refreshes = true) =>
    new NovaFlowClient({
      baseUrl: 'http://api.test',
      transport,
      auth: new MemoryAuthProvider(
        { accountId: 'a', workspaceId: 'w', role: 'member' },
        {
          onRefresh: () => {
            refreshCounter.n += 1;
            return Promise.resolve(refreshes ? { accountId: 'a', workspaceId: 'w', role: 'member', token: 'fresh' } : null);
          },
        },
      ),
    });

  it('401 then success → one refresh, one retry, resolves', async () => {
    const counter = { n: 0 };
    const transport = new FakeTransport((_req, i) =>
      i === 0 ? errEnvelope(401, 'UNAUTHORIZED', 'stale') : ok({ status: 'ok' }),
    );
    const client = base(transport, counter);

    await expect(client.health()).resolves.toEqual({ status: 'ok' });
    expect(counter.n).toBe(1); // refreshed exactly once
    expect(transport.sent.length).toBe(2); // original + one retry
    expect(transport.sent[1]!.headers['authorization']).toBe('Bearer fresh'); // retry used fresh creds
  });

  it('persistent 401 → one refresh, one retry, then throws (no loop)', async () => {
    const counter = { n: 0 };
    const transport = new FakeTransport(() => errEnvelope(401, 'UNAUTHORIZED', 'still stale'));
    const client = base(transport, counter);

    await expect(client.health()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(counter.n).toBe(1); // exactly one refresh attempt — not a storm
    expect(transport.sent.length).toBe(2); // exactly one retry — not an infinite loop
  });

  it('401 with no available credentials → one refresh attempt, no retry', async () => {
    const counter = { n: 0 };
    const transport = new FakeTransport(() => errEnvelope(401, 'UNAUTHORIZED', 'stale'));
    const client = base(transport, counter, /* refreshes */ false);

    await expect(client.health()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(counter.n).toBe(1);
    expect(transport.sent.length).toBe(1); // refresh failed → no retry
  });

  it('concurrent 401s share a single refresh (single-flight)', async () => {
    const counter = { n: 0 };
    const transport = new FakeTransport((_req, i) => (i < 2 ? errEnvelope(401, 'UNAUTHORIZED') : ok({ status: 'ok' })));
    const client = base(transport, counter);

    await Promise.all([client.health(), client.health()]);
    expect(counter.n).toBe(1); // both requests shared one refresh
  });

  // 041: with a REAL session-token rotation (refresh mints a new opaque token), a single 401 still
  // triggers exactly one refresh + one retry, and the retry carries the rotated bearer token.
  it('real token rotation on 401 → one refresh, one retry, retry uses the rotated session token', async () => {
    let issued = 0;
    const refreshCalls = { n: 0 };
    const transport = new FakeTransport((_req, i) =>
      i === 0 ? errEnvelope(401, 'UNAUTHORIZED', 'stale session') : ok({ status: 'ok' }),
    );
    const client = new NovaFlowClient({
      baseUrl: 'http://api.test',
      transport,
      auth: new MemoryAuthProvider(
        { accountId: 'a', workspaceId: 'w', role: 'member', token: 'session-v1' },
        {
          onRefresh: () => {
            refreshCalls.n += 1;
            issued += 1;
            // Simulate POST /v1/auth/refresh returning a freshly-minted, rotated token.
            return Promise.resolve({ accountId: 'a', workspaceId: 'w', role: 'member', token: `session-v${issued + 1}` });
          },
        },
      ),
    });

    await expect(client.health()).resolves.toEqual({ status: 'ok' });
    expect(refreshCalls.n).toBe(1);
    expect(transport.sent.length).toBe(2);
    expect(transport.sent[0]!.headers['authorization']).toBe('Bearer session-v1');
    expect(transport.sent[1]!.headers['authorization']).toBe('Bearer session-v2');
  });
});
