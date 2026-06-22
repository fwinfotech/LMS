import { NovaFlowClient, type Transport } from '@repo/novaflow-api-client';
import { describe, expect, it } from 'vitest';

import { createMobileSession } from './session';

interface Sent {
  method: string;
  path: string;
  auth?: string;
  body: unknown;
}

function makeClient(): { client: NovaFlowClient; sent: Sent[]; session: ReturnType<typeof createMobileSession> } {
  const sent: Sent[] = [];
  const holder: { client?: NovaFlowClient } = {};
  const session = createMobileSession(() => holder.client!);
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      sent.push({ method: req.method, path, auth: req.headers['authorization'], body: req.body ? JSON.parse(req.body) : undefined });
      if (req.method === 'POST' && path === '/v1/auth/login') {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { token: 'sess-1', accountId: 'acc', email: 'a@b.co', expires: 't' }, meta: {} } });
      }
      if (req.method === 'GET' && path === '/v1/auth/me') {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { accountId: 'acc', workspaceId: 'ws', role: 'org_admin', email: 'a@b.co', displayName: null, kind: 'session' }, meta: {} } });
      }
      if (req.method === 'POST' && path === '/v1/auth/logout') {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { ok: true }, meta: {} } });
      }
      if (req.method === 'GET' && path === '/v1/health') {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { status: 'ok' }, meta: {} } });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const client = new NovaFlowClient({ baseUrl: 'http://test', transport, auth: session.provider });
  holder.client = client;
  return { client, sent, session };
}

describe('mobile session (real auth bridge)', () => {
  it('login establishes a session token + server-resolved role; logout clears it', async () => {
    const { sent, session } = makeClient();
    const state = await session.login('a@b.co', 'sup3rsecret', 'ws');
    expect(state.token).toBe('sess-1');
    expect(state.role).toBe('org_admin'); // resolved from /v1/auth/me, not picked
    expect(session.current()?.token).toBe('sess-1');

    // The /v1/auth/me request carried the session bearer token.
    const me = sent.find((s) => s.path === '/v1/auth/me');
    expect(me?.auth).toBe('Bearer sess-1');

    await session.logout();
    expect(session.current()).toBeNull();
  });

  it('stamps the session token onto subsequent requests via the shared AuthProvider', async () => {
    const { client, sent, session } = makeClient();
    await session.login('a@b.co', 'sup3rsecret', 'ws');
    sent.length = 0;
    await client.health();
    expect(sent[0]!.auth).toBe('Bearer sess-1');
  });
});
