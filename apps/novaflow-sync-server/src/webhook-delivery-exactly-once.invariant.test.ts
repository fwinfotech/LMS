import { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { GraphService, NodeTypeRegistry, PgEdgeRepository, PgNodeRepository, SYSTEM_NODE_TYPES } from '@repo/graph-core';
import { signPayload, verifySignature, WebhookTransport, WorkerSandboxHost, type HostFetcher } from '@repo/workflow-engine';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadConfig } from './config';
import { WebhookDispatcher } from './webhook-dispatcher';

/**
 * INVARIANT: webhook-delivery-exactly-once (060 SC-008, Art. VI).
 *
 * The same logical event to the same endpoint is delivered exactly once across system retries (unique
 * (endpoint_id, logical_event_id)); signatures verify for untampered and fail for tampered payloads; a
 * persistently-failing endpoint is quarantined within its threshold.
 */
describe.skipIf(!hasTestDb)('INVARIANT webhook-delivery-exactly-once (SC-008)', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;

  const makeGraph = () => {
    const nodeTypes = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
    nodeTypes.register({ name: 'WebhookEndpoint', properties: {} });
    return new GraphService({ nodes: new PgNodeRepository(pool), edges: new PgEdgeRepository(pool), nodeTypes });
  };

  const makeDispatcher = (fetcher: HostFetcher, threshold = 2) => {
    const graph = makeGraph();
    const sandbox = new WorkerSandboxHost({ fetcher, resolver: async () => ['93.184.216.34'] });
    const transport = new WebhookTransport({ sandbox });
    const config = { ...loadConfig(), webhookQuarantineThreshold: threshold };
    return { graph, dispatcher: new WebhookDispatcher({ pool, graph, transport, audit: new AuditService(pool), config }) };
  };

  it('the same logical event to the same endpoint is delivered exactly once across retries', async () => {
    const ws = await newWs();
    const fetcher = vi.fn(async () => ({ status: 200, body: 'ok' }));
    const { graph, dispatcher } = makeDispatcher(fetcher);
    const ep = await graph.createNode({ workspaceId: ws, type: 'WebhookEndpoint', properties: { url: 'https://hooks.allowed.com/x', secret: 's', events: ['node.created'], status: 'active', consecutiveFailures: 0 } });

    await dispatcher.dispatch(ws, 'node.created', 'evt-1', { a: 1 });
    await dispatcher.dispatch(ws, 'node.created', 'evt-1', { a: 1 }); // retry same logical event
    await dispatcher.dispatch(ws, 'node.created', 'evt-1', { a: 1 });

    expect(fetcher).toHaveBeenCalledTimes(1); // exactly one network delivery
    const rows = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM webhook_deliveries WHERE endpoint_id=$1 AND logical_event_id='evt-1'`, [ep.id]);
    expect(Number(rows.rows[0]!.n)).toBe(1);
  });

  it('signatures verify for untampered payloads and fail for tampered ones', () => {
    const sig = signPayload('secret', '{"x":1}');
    expect(verifySignature('secret', '{"x":1}', sig)).toBe(true);
    expect(verifySignature('secret', '{"x":2}', sig)).toBe(false);
  });

  it('a persistently-failing endpoint is quarantined within its threshold', async () => {
    const ws = await newWs();
    const fetcher = vi.fn(async () => ({ status: 500, body: 'boom' }));
    const { graph, dispatcher } = makeDispatcher(fetcher, 2);
    const ep = await graph.createNode({ workspaceId: ws, type: 'WebhookEndpoint', properties: { url: 'https://hooks.allowed.com/x', secret: 's', events: ['node.created'], status: 'active', consecutiveFailures: 0 } });

    await dispatcher.dispatch(ws, 'node.created', 'e1', {});
    await dispatcher.dispatch(ws, 'node.created', 'e2', {});

    const updated = await graph.getNode(ws, ep.id);
    expect(updated.properties['status']).toBe('quarantined');
  });
});
