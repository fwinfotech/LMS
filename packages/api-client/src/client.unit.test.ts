import { describe, expect, it } from 'vitest';

import { MemoryAuthProvider } from './auth';
import { NovaFlowClient } from './client';
import { isApiError } from './errors';
import { created, errEnvelope, FakeTransport, noContent, ok } from './test-support';
import type { GraphNode } from './types';

const AUTH = { accountId: 'acc-1', workspaceId: 'ws-1', role: 'org_owner' };
const NODE: GraphNode = {
  id: 'n1',
  workspaceId: 'ws-1',
  type: 'Task',
  properties: { title: 'x' },
  created: 't',
  updated: 't',
  deleted: null,
};

const mk = (transport: FakeTransport): NovaFlowClient =>
  new NovaFlowClient({
    baseUrl: 'http://api.test/',
    auth: new MemoryAuthProvider(AUTH),
    transport,
    idGenerator: (() => {
      let n = 0;
      return () => `idem-${(n += 1)}`;
    })(),
  });

describe('NovaFlowClient', () => {
  it('unwraps the {data} envelope', async () => {
    const client = mk(new FakeTransport(() => ok(NODE)));
    expect(await client.getNode('n1')).toEqual(NODE);
  });

  it('stamps auth headers and builds the URL', async () => {
    const t = new FakeTransport(() => ok(NODE));
    await mk(t).getNode('n1');
    const req = t.sent[0]!;
    expect(req.url).toBe('http://api.test/v1/nodes/n1');
    expect(req.headers['x-account-id']).toBe('acc-1');
    expect(req.headers['x-workspace-id']).toBe('ws-1');
    expect(req.headers['x-role']).toBe('org_owner');
  });

  it('sends an Idempotency-Key on POST and a JSON body', async () => {
    const t = new FakeTransport(() => created(NODE));
    await mk(t).createNode({ type: 'Task', properties: { title: 'x' } });
    const req = t.sent[0]!;
    expect(req.method).toBe('POST');
    expect(req.headers['idempotency-key']).toBe('idem-1');
    expect(req.headers['content-type']).toBe('application/json');
    expect(JSON.parse(req.body!)).toEqual({ type: 'Task', properties: { title: 'x' } });
  });

  it('uses a caller-supplied idempotency key when given', async () => {
    const t = new FakeTransport(() => created(NODE));
    await mk(t).createNode({ type: 'Task' }, { idempotencyKey: 'stable-key' });
    expect(t.sent[0]!.headers['idempotency-key']).toBe('stable-key');
  });

  it('does NOT send an idempotency key on GET', async () => {
    const t = new FakeTransport(() => ok(NODE));
    await mk(t).getNode('n1');
    expect(t.sent[0]!.headers['idempotency-key']).toBeUndefined();
  });

  it('builds query strings (listOps since)', async () => {
    const t = new FakeTransport(() => ok([]));
    await mk(t).listOps('doc-1', 5);
    expect(t.sent[0]!.url).toBe('http://api.test/v1/docs/doc-1/ops?since=5');
  });

  it('edgesByType GETs /v1/edges?type= and unwraps the edge array', async () => {
    const edges = [{ id: 'e1', workspaceId: 'ws-1', from: 'a', to: 'b', type: 'depends_on', properties: {}, created: 't', deleted: null }];
    const t = new FakeTransport(() => ok(edges));
    const got = await mk(t).edgesByType('depends_on');
    expect(got).toEqual(edges);
    expect(t.sent[0]!.method).toBe('GET');
    expect(t.sent[0]!.url).toBe('http://api.test/v1/edges?type=depends_on');
    expect(t.sent[0]!.headers['idempotency-key']).toBeUndefined();
  });

  it('edgesByType maps an error envelope to a typed ApiError', async () => {
    const t = new FakeTransport(() => errEnvelope(422, 'VALIDATION_FAILED', 'Edge type is required'));
    await expect(mk(t).edgesByType('')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('returns undefined for 204 (deleteNode)', async () => {
    const t = new FakeTransport(() => noContent());
    expect(await mk(t).deleteNode('n1')).toBeUndefined();
  });

  it('throws a typed ApiError on an error envelope', async () => {
    const t = new FakeTransport(() => errEnvelope(422, 'PARSE_ERROR', 'bad', { line: 1, column: 2 }));
    await expect(mk(t).query('tasks(filter: {')).rejects.toMatchObject({ code: 'PARSE_ERROR' });
  });

  it('maps a transport rejection to NETWORK_ERROR', async () => {
    const t = new FakeTransport(() => {
      throw new Error('connection reset');
    });
    try {
      await mk(t).getNode('n1');
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(isApiError(err) && err.code).toBe('NETWORK_ERROR');
    }
  });
});
