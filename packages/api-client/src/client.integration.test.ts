import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MemoryAuthProvider } from './auth';
import { NovaFlowClient } from './client';

/**
 * Integration: the production FetchTransport against a real HTTP server speaking the `{data,meta}`
 * envelope over a real socket — proves URL building, header propagation, JSON parse, envelope
 * unwrap, and error mapping end-to-end (not just against a fake transport).
 */

let server: Server;
let baseUrl: string;
let lastHeaders: Record<string, string | string[] | undefined> = {};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    lastHeaders = req.headers;
    const url = req.url ?? '';
    if (req.method === 'GET' && url === '/v1/health') {
      return send(res, 200, { data: { status: 'ok' }, meta: {} });
    }
    if (req.method === 'POST' && url === '/v1/nodes') {
      const body = JSON.parse((await readBody(req)) || '{}') as { type: string; properties?: unknown };
      return send(res, 201, {
        data: { id: 'srv-1', workspaceId: 'w', type: body.type, properties: body.properties ?? {}, created: 't', updated: 't', deleted: null },
        meta: {},
      });
    }
    if (req.method === 'GET' && url === '/v1/nodes/missing') {
      return send(res, 404, { error: { code: 'NOT_FOUND', message: 'Node missing not found' }, meta: {} });
    }
    // 056 grant → preview → revoke roundtrip.
    if (req.method === 'POST' && url === '/v1/nodes/n1/grants') {
      const body = JSON.parse((await readBody(req)) || '{}') as { subject: string; level: string };
      return send(res, 201, {
        data: { id: 'g1', workspaceId: 'w', from: body.subject, to: 'n1', type: 'granted_access', properties: { level: body.level }, created: 't', deleted: null },
        meta: {},
      });
    }
    if (req.method === 'GET' && url === '/v1/nodes/n1/effective-permission?subject=sub-1') {
      return send(res, 200, {
        data: { level: 'write', explanation: [{ kind: 'direct-grant', level: 'write', grantEdgeId: 'g1', grantedOn: 'n1', subject: 'sub-1', containmentPath: [] }] },
        meta: {},
      });
    }
    if (req.method === 'GET' && url === '/v1/nodes/n1/grants') {
      return send(res, 200, {
        data: [{ id: 'g1', workspaceId: 'w', from: 'sub-1', to: 'n1', type: 'granted_access', properties: { level: 'write' }, created: 't', deleted: null }],
        meta: {},
      });
    }
    if (req.method === 'DELETE' && url === '/v1/nodes/n1/grants/g1') {
      res.writeHead(204);
      return res.end();
    }
    if (req.method === 'POST' && url === '/v1/query') {
      return send(res, 422, { error: { code: 'PARSE_ERROR', message: 'bad', details: { line: 1, column: 3 } }, meta: {} });
    }
    // 060 monetization & ecosystem.
    if (req.method === 'GET' && url === '/v1/billing') {
      return send(res, 200, { data: { id: 's1', workspaceId: 'w', planTier: 'pro', status: 'active', providerSubscriptionId: 'sub', currentPeriodStart: null, currentPeriodEnd: '2026-07', seatsPurchased: 10, seatsInUse: 2 }, meta: {} });
    }
    if (req.method === 'POST' && url === '/v1/webhooks') {
      return send(res, 403, { error: { code: 'LIMIT_REACHED', message: 'limit', details: { limit: 0, current: 0 } }, meta: {} });
    }
    if (req.method === 'GET' && url === '/v1/entitlements') {
      return send(res, 200, { data: { tier: 'pro', flags: { webhooks: true }, limits: { max_webhook_endpoints: { limit: 5, current: 1 } } }, meta: {} });
    }
    if (req.method === 'POST' && url === '/v1/marketplace/install') {
      return send(res, 400, { error: { code: 'SIGNATURE_INVALID', message: 'bad sig' }, meta: {} });
    }
    return send(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found' }, meta: {} });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const mk = () => new NovaFlowClient({ baseUrl, auth: new MemoryAuthProvider({ accountId: 'acc', workspaceId: 'w', role: 'org_owner' }) });

describe('NovaFlowClient (integration, real socket)', () => {
  it('GET /v1/health unwraps data', async () => {
    expect(await mk().health()).toEqual({ status: 'ok' });
  });

  it('POST /v1/nodes sends auth + idempotency headers and returns the node', async () => {
    const node = await mk().createNode({ type: 'Task', properties: { title: 'real' } });
    expect(node.id).toBe('srv-1');
    expect(node.type).toBe('Task');
    expect(lastHeaders['x-account-id']).toBe('acc');
    expect(lastHeaders['idempotency-key']).toBeDefined();
  });

  it('maps a 404 envelope to ApiError NOT_FOUND', async () => {
    await expect(mk().getNode('missing')).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });

  it('maps a 422 PARSE_ERROR with line/column', async () => {
    try {
      await mk().query('tasks(filter: {');
      expect.unreachable();
    } catch (err) {
      expect((err as { code: string }).code).toBe('PARSE_ERROR');
      expect((err as { position: unknown }).position).toEqual({ line: 1, column: 3 });
    }
  });

  // 056 (FR-010/FR-011/FR-021): the grant → preview → revoke methods round-trip over the wire.
  it('grantAccess → effectivePermission → listGrants → revokeGrant round-trip', async () => {
    const c = mk();
    const grant = await c.grantAccess('n1', { subject: 'sub-1', level: 'write' });
    expect(grant.type).toBe('granted_access');
    expect(grant.properties.level).toBe('write');

    const ep = await c.effectivePermission('n1', 'sub-1');
    expect(ep.level).toBe('write');
    expect(ep.explanation[0]?.kind).toBe('direct-grant');

    const grants = await c.listGrants('n1');
    expect(grants.map((g) => g.id)).toEqual(['g1']);

    await expect(c.revokeGrant('n1', 'g1')).resolves.toBeUndefined();
  });

  // 060 monetization & ecosystem methods + error-code mapping.
  it('getBilling unwraps the subscription view', async () => {
    const b = await mk().getBilling();
    expect(b.planTier).toBe('pro');
    expect(b.seatsPurchased).toBe(10);
  });

  it('getEntitlements unwraps flags + limits', async () => {
    const e = await mk().getEntitlements();
    expect(e.flags['webhooks']).toBe(true);
    expect(e.limits['max_webhook_endpoints']?.limit).toBe(5);
  });

  it('createWebhook maps a 403 LIMIT_REACHED to a typed ApiError with counts', async () => {
    try {
      await mk().createWebhook('https://h.example.com/x', ['node.created']);
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as { code: string }).code).toBe('LIMIT_REACHED');
      expect((err as { details?: { limit?: number } }).details?.limit).toBe(0);
    }
  });

  it('installPackage maps a 400 SIGNATURE_INVALID to a typed ApiError', async () => {
    try {
      await mk().installPackage('pkg-1');
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as { code: string }).code).toBe('SIGNATURE_INVALID');
    }
  });
});
