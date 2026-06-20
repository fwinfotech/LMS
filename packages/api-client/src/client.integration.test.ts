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
});
