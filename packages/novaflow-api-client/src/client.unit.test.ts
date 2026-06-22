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
  createdBy: null,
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

  it('search GETs /v1/search with URL-encoded term + limit/offset and unwraps .data (FR-015)', async () => {
    const result = { hits: [{ id: 'n1', type: 'Task', title: 'Quarterly Roadmap', rank: 1 }], total: 1, limit: 10, offset: 0 };
    const t = new FakeTransport(() => ok(result));
    const got = await mk(t).search('road map & budget', { limit: 10, offset: 0 });
    expect(got).toEqual(result);
    expect(t.sent[0]!.method).toBe('GET');
    // special characters (space, &) are URL-encoded in the query string.
    expect(t.sent[0]!.url).toBe('http://api.test/v1/search?term=road%20map%20%26%20budget&limit=10&offset=0');
    // GET carries no idempotency key.
    expect(t.sent[0]!.headers['idempotency-key']).toBeUndefined();
  });

  it('search omits undefined limit/offset from the query string', async () => {
    const t = new FakeTransport(() => ok({ hits: [], total: 0, limit: 20, offset: 0 }));
    await mk(t).search('roadmap');
    expect(t.sent[0]!.url).toBe('http://api.test/v1/search?term=roadmap');
  });

  it('search maps an error envelope to a typed ApiError code (Principle IX)', async () => {
    const t = new FakeTransport(() => errEnvelope(422, 'VALIDATION_FAILED', 'Search term too long', { searchCode: 'SEARCH_TERM_TOO_LONG' }));
    await expect(mk(t).search('x'.repeat(5000))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('returns undefined for 204 (deleteNode)', async () => {
    const t = new FakeTransport(() => noContent());
    expect(await mk(t).deleteNode('n1')).toBeUndefined();
  });

  it('throws a typed ApiError on an error envelope', async () => {
    const t = new FakeTransport(() => errEnvelope(422, 'PARSE_ERROR', 'bad', { line: 1, column: 2 }));
    await expect(mk(t).query('tasks(filter: {')).rejects.toMatchObject({ code: 'PARSE_ERROR' });
  });

  // --- 047 critical-path & scheduling ---

  it('schedule() unwraps .data and threads the at-risk threshold (FR-016)', async () => {
    const result = { duration: 6, criticalPath: ['A'], tasks: [] };
    const t = new FakeTransport(() => ok(result));
    expect(await mk(t).schedule({ atRiskThreshold: 2 })).toEqual(result);
    expect(t.sent[0]!.url).toBe('http://api.test/v1/schedule?atRiskThreshold=2');
    expect(t.sent[0]!.headers['idempotency-key']).toBeUndefined();
  });

  it('schedule() maps an error code to a typed ApiError', async () => {
    const t = new FakeTransport(() => errEnvelope(422, 'VALIDATION_FAILED', 'cycle', { reason: 'DEPENDENCY_CYCLE' }));
    await expect(mk(t).schedule()).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('scheduleWhatIf() POSTs the body, sends NO Idempotency-Key (pure read), unwraps .data', async () => {
    const result = { baselineDuration: 6, newDuration: 9, movedMilestone: true };
    const t = new FakeTransport(() => ok(result));
    expect(await mk(t).scheduleWhatIf({ taskId: 'B', duration: 6 })).toEqual(result);
    const req = t.sent[0]!;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('http://api.test/v1/schedule/whatif');
    expect(req.headers['idempotency-key']).toBeUndefined();
    expect(JSON.parse(req.body!)).toEqual({ taskId: 'B', duration: 6 });
  });

  it('scheduleWhatIf() maps an error code to a typed ApiError (FR-016)', async () => {
    const t = new FakeTransport(() => errEnvelope(404, 'NOT_FOUND', 'no task'));
    await expect(mk(t).scheduleWhatIf({ taskId: 'zzz', duration: 1 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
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

  // --- 052 conflict inbox ---

  it('listConflicts() GETs /v1/conflicts?status= and unwraps the card array (no idempotency key)', async () => {
    const cards = [
      { id: 'c1', workspaceId: 'ws-1', nodeId: 'n1', field: 'status', candidates: [], owner: 'a', status: 'open', createdAt: 't' },
    ];
    const t = new FakeTransport(() => ok(cards));
    expect(await mk(t).listConflicts('open')).toEqual(cards);
    expect(t.sent[0]!.url).toBe('http://api.test/v1/conflicts?status=open');
    expect(t.sent[0]!.method).toBe('GET');
    expect(t.sent[0]!.headers['idempotency-key']).toBeUndefined();
  });

  it('listConflicts() defaults to open and maps an error code to a typed ApiError', async () => {
    const t = new FakeTransport(() => ok([]));
    await mk(t).listConflicts();
    expect(t.sent[0]!.url).toBe('http://api.test/v1/conflicts?status=open');

    const e = new FakeTransport(() => errEnvelope(403, 'FORBIDDEN', 'no'));
    await expect(mk(e).listConflicts()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('resolveConflict() POSTs choice+value with an Idempotency-Key and unwraps .data', async () => {
    const card = { id: 'c1', workspaceId: 'ws-1', nodeId: 'n1', field: 'status', candidates: [], owner: 'a', status: 'resolved', createdAt: 't' };
    const t = new FakeTransport(() => ok(card));
    expect(await mk(t).resolveConflict('c1', 'merge', 'in_review')).toEqual(card);
    const req = t.sent[0]!;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('http://api.test/v1/conflicts/c1/resolve');
    expect(req.headers['idempotency-key']).toBe('idem-1');
    expect(JSON.parse(req.body!)).toEqual({ choice: 'merge', value: 'in_review' });
  });

  it('resolveConflict() omits value for mine/theirs and maps NOT_FOUND', async () => {
    const t = new FakeTransport(() => ok({}));
    await mk(t).resolveConflict('c1', 'theirs');
    expect(JSON.parse(t.sent[0]!.body!)).toEqual({ choice: 'theirs' });

    const e = new FakeTransport(() => errEnvelope(404, 'NOT_FOUND', 'gone'));
    await expect(mk(e).resolveConflict('zzz', 'mine')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  // --- 052 presence ---

  it('heartbeat() POSTs /v1/nodes/:id/presence and unwraps the viewer array', async () => {
    const viewers = [{ accountId: 'a', lastSeen: 't' }];
    const t = new FakeTransport(() => ok(viewers));
    expect(await mk(t).heartbeat('n1')).toEqual(viewers);
    expect(t.sent[0]!.method).toBe('POST');
    expect(t.sent[0]!.url).toBe('http://api.test/v1/nodes/n1/presence');
  });

  it('heartbeat() maps a not-found node to a typed ApiError', async () => {
    const t = new FakeTransport(() => errEnvelope(404, 'NOT_FOUND', 'gone'));
    await expect(mk(t).heartbeat('zzz')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('getPresence() GETs the viewer list (no idempotency key)', async () => {
    const t = new FakeTransport(() => ok([]));
    expect(await mk(t).getPresence('n1')).toEqual([]);
    expect(t.sent[0]!.method).toBe('GET');
    expect(t.sent[0]!.url).toBe('http://api.test/v1/nodes/n1/presence');
    expect(t.sent[0]!.headers['idempotency-key']).toBeUndefined();
  });

  it('leavePresence() DELETEs and resolves void; maps an error code', async () => {
    const t = new FakeTransport(() => noContent());
    await expect(mk(t).leavePresence('n1')).resolves.toBeUndefined();
    expect(t.sent[0]!.method).toBe('DELETE');
    expect(t.sent[0]!.url).toBe('http://api.test/v1/nodes/n1/presence');

    const e = new FakeTransport(() => errEnvelope(403, 'FORBIDDEN', 'no'));
    await expect(mk(e).leavePresence('n1')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  // --- 042 audit / activity ---

  const envWithMeta = <T>(data: T, meta: Record<string, unknown>, status = 200) => ({
    status,
    headers: {},
    body: { data, meta },
  });

  const ENTRY = {
    seq: 1,
    id: 'a1',
    workspaceId: 'ws-1',
    actorId: 'acc-1',
    action: 'node.created',
    target: 'n1',
    payload: { id: 'n1' },
    prevHash: null,
    hash: 'h1',
    created: 't',
  };

  it('listAudit() unwraps .data into entries and meta.nextCursor into the page', async () => {
    const t = new FakeTransport(() => envWithMeta([ENTRY], { nextCursor: '7' }));
    const page = await mk(t).listAudit({ action: 'node.created' }, '3');
    expect(page.entries).toEqual([ENTRY]);
    expect(page.nextCursor).toBe('7');
    const req = t.sent[0]!;
    expect(req.url).toContain('action=node.created');
    expect(req.url).toContain('cursor=3');
  });

  it('listAudit() exhausted page yields a null cursor', async () => {
    const t = new FakeTransport(() => envWithMeta([ENTRY], { nextCursor: null }));
    expect((await mk(t).listAudit()).nextCursor).toBeNull();
  });

  it('listAudit() maps an authz error to a typed ApiError', async () => {
    const t = new FakeTransport(() => errEnvelope(403, 'FORBIDDEN', 'no'));
    await expect(mk(t).listAudit()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('auditHead() and verifyAudit() unwrap .data', async () => {
    expect(await mk(new FakeTransport(() => ok({ headHash: 'h', count: 3 }))).auditHead()).toEqual({ headHash: 'h', count: 3 });
    expect(await mk(new FakeTransport(() => ok({ ok: false, brokenAt: 4 }))).verifyAudit()).toEqual({ ok: false, brokenAt: 4 });
  });

  it('listActivity() unwraps items + meta.nextCursor and sends the cursor', async () => {
    const item = { id: 'audit:1', kind: 'audit', actorId: 'a', action: 'node.created', target: 'n1', description: 'a created n1', created: 't', seq: 1, deepLink: null };
    const t = new FakeTransport(() => envWithMeta([item], { nextCursor: '5' }));
    const page = await mk(t).listActivity('9', 50);
    expect(page.items).toEqual([item]);
    expect(page.nextCursor).toBe('5');
    expect(t.sent[0]!.url).toContain('cursor=9');
    expect(t.sent[0]!.url).toContain('limit=50');
  });

  // --- 054 time-tracking (T019) ---
  const teNode = (over: Record<string, unknown> = {}): GraphNode => ({
    ...NODE,
    id: 'te1',
    type: 'TimeEntry',
    properties: { startedAt: '2026-06-20T09:00:00Z', endedAt: '2026-06-20T09:25:00Z', durationSeconds: 1500, source: 'focus', ...over },
    createdBy: 'acc-1',
  });

  it('createTimeEntry() creates a TimeEntry node then links it via tracked_for, unwrapping to a flat shape', async () => {
    const t = new FakeTransport((req) =>
      req.url.endsWith('/v1/nodes')
        ? created(teNode())
        : created({ id: 'edge1', workspaceId: 'ws-1', from: 'te1', to: 'task-9', type: 'tracked_for', properties: {}, created: 't', deleted: null }),
    );
    const entry = await mk(t).createTimeEntry({ taskId: 'task-9', startedAt: '2026-06-20T09:00:00Z', endedAt: '2026-06-20T09:25:00Z', durationSeconds: 1500, source: 'focus' });
    expect(entry).toEqual({ id: 'te1', taskId: 'task-9', startedAt: '2026-06-20T09:00:00Z', endedAt: '2026-06-20T09:25:00Z', durationSeconds: 1500, source: 'focus', createdBy: 'acc-1' });
    // Two writes: node POST then edge POST.
    expect(t.sent.map((r) => r.url.replace('http://api.test', ''))).toEqual(['/v1/nodes', '/v1/edges']);
    expect(JSON.parse(t.sent[0]!.body!)).toEqual({ type: 'TimeEntry', properties: { startedAt: '2026-06-20T09:00:00Z', endedAt: '2026-06-20T09:25:00Z', durationSeconds: 1500, source: 'focus' } });
    expect(JSON.parse(t.sent[1]!.body!)).toEqual({ type: 'tracked_for', from: 'te1', to: 'task-9' });
  });

  it('createTimeEntry() sends a derived stable Idempotency-Key to BOTH node and edge writes (exactly-once on replay)', async () => {
    const t = new FakeTransport((req) =>
      req.url.endsWith('/v1/nodes')
        ? created(teNode())
        : created({ id: 'edge1', workspaceId: 'ws-1', from: 'te1', to: 'task-9', type: 'tracked_for', properties: {}, created: 't', deleted: null }),
    );
    await mk(t).createTimeEntry({ taskId: 'task-9', startedAt: '2026-06-20T09:00:00Z', endedAt: '2026-06-20T09:25:00Z', durationSeconds: 1500 }, { idempotencyKey: 'stable' });
    expect(t.sent[0]!.headers['idempotency-key']).toBe('stable:node');
    expect(t.sent[1]!.headers['idempotency-key']).toBe('stable:edge');
  });

  it('createTimeEntry() maps a server validation error (end_before_start) to a typed ApiError, never a throw of 500', async () => {
    const t = new FakeTransport(() => errEnvelope(422, 'VALIDATION_FAILED', 'end before start', { reason: 'time_entry.end_before_start' }));
    await expect(
      mk(t).createTimeEntry({ taskId: 'task-9', startedAt: '2026-06-20T10:00:00Z', endedAt: '2026-06-20T09:00:00Z', durationSeconds: 0 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('listTimeEntries() resolves tracked_for edges to entry nodes, filtered to the task, newest first', async () => {
    const edges = [
      { id: 'e1', workspaceId: 'ws-1', from: 'teA', to: 'task-9', type: 'tracked_for', properties: {}, created: 't', deleted: null },
      { id: 'e2', workspaceId: 'ws-1', from: 'teB', to: 'task-9', type: 'tracked_for', properties: {}, created: 't', deleted: null },
      { id: 'e3', workspaceId: 'ws-1', from: 'teC', to: 'other', type: 'tracked_for', properties: {}, created: 't', deleted: null },
    ];
    const t = new FakeTransport((req) => {
      if (req.url.includes('/v1/edges')) return ok(edges);
      if (req.url.endsWith('/v1/nodes/teA')) return ok({ ...teNode({ startedAt: '2026-06-20T08:00:00Z' }), id: 'teA' });
      return ok({ ...teNode({ startedAt: '2026-06-20T11:00:00Z' }), id: 'teB' });
    });
    const entries = await mk(t).listTimeEntries('task-9');
    expect(entries.map((e) => e.id)).toEqual(['teB', 'teA']); // newest first; teC excluded
  });

  it('throughput() GETs /v1/analytics/throughput with period/window/user and no Idempotency-Key', async () => {
    const series = { period: 'day', timezoneOffsetMinutes: 0, buckets: [], samples: [] };
    const t = new FakeTransport(() => ok(series));
    const got = await mk(t).throughput({ period: 'day', window: 7, user: 'u1' });
    expect(got).toEqual(series);
    expect(t.sent[0]!.method).toBe('GET');
    expect(t.sent[0]!.url).toContain('period=day');
    expect(t.sent[0]!.url).toContain('window=7');
    expect(t.sent[0]!.url).toContain('user=u1');
    expect(t.sent[0]!.headers['idempotency-key']).toBeUndefined();
  });
});
