import { CrdtService, encodeState, PgOpLogStore, type Update } from '@novaflow/crdt';
import type { Pool } from '@novaflow/database';
import { GraphService, PgEdgeRepository, PgNodeRepository } from '@novaflow/graph-core';
import { makeContext, NovaqlExecutor } from '@novaflow/novaql';
import { PolicyService } from '@novaflow/permissions';
import { envelope, systemClock } from '@novaflow/shared-kernel';
import { TemporalService } from '@novaflow/temporal';
import type { FastifyInstance } from 'fastify';

import { policyPrincipal, requirePrincipal } from './guards';

const b64encode = (u: Uint8Array): string => Buffer.from(u).toString('base64');
const b64decode = (s: string): Update => new Uint8Array(Buffer.from(s, 'base64'));

const freeform = { type: 'object', additionalProperties: true } as const;

/** Mounts the graph / NovaQL / CRDT routes onto the app (PRD §6.1–6.2, §7). */
export function registerRoutes(app: FastifyInstance, pool: Pool): void {
  const graph = new GraphService({
    nodes: new PgNodeRepository(pool),
    edges: new PgEdgeRepository(pool),
  });
  const executor = new NovaqlExecutor(pool);
  const store = new PgOpLogStore(pool);
  const crdt = new CrdtService({ store, snapshotEvery: 50 });
  const temporal = new TemporalService(store);
  const policy = new PolicyService();

  // --- nodes ---
  app.post(
    '/v1/nodes',
    {
      schema: {
        body: {
          type: 'object',
          required: ['type'],
          additionalProperties: false,
          properties: { type: { type: 'string' }, id: { type: 'string' }, properties: freeform },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      policy.assertCan(policyPrincipal(p), 'node:create');
      const body = req.body as { type: string; id?: string; properties?: Record<string, unknown> };
      const node = await graph.createNode({
        workspaceId: p.workspaceId,
        type: body.type,
        properties: body.properties ?? {},
        ...(body.id ? { id: body.id } : {}),
      });
      reply.code(201);
      return envelope(node);
    },
  );

  app.get('/v1/nodes/:id', async (req) => {
    const p = requirePrincipal(req);
    const { id } = req.params as { id: string };
    return envelope(await graph.getNode(p.workspaceId, id));
  });

  app.patch(
    '/v1/nodes/:id',
    {
      schema: {
        body: {
          type: 'object',
          required: ['properties'],
          additionalProperties: false,
          properties: { properties: freeform },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      policy.assertCan(policyPrincipal(p), 'node:update');
      const { id } = req.params as { id: string };
      const body = req.body as { properties: Record<string, unknown> };
      return envelope(await graph.updateNode(p.workspaceId, id, body.properties));
    },
  );

  app.delete('/v1/nodes/:id', async (req, reply) => {
    const p = requirePrincipal(req);
    policy.assertCan(policyPrincipal(p), 'node:delete');
    const { id } = req.params as { id: string };
    await graph.deleteNode(p.workspaceId, id);
    return reply.code(204).send();
  });

  app.get('/v1/nodes/:id/impact', async (req) => {
    const p = requirePrincipal(req);
    const { id } = req.params as { id: string };
    return envelope(await graph.impact(p.workspaceId, id));
  });

  // --- edges ---
  app.post(
    '/v1/edges',
    {
      schema: {
        body: {
          type: 'object',
          required: ['from', 'to', 'type'],
          additionalProperties: false,
          properties: {
            from: { type: 'string' },
            to: { type: 'string' },
            type: { type: 'string' },
            properties: freeform,
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      policy.assertCan(policyPrincipal(p), 'edge:create');
      const body = req.body as {
        from: string;
        to: string;
        type: string;
        properties?: Record<string, unknown>;
      };
      const edge = await graph.linkNodes({
        workspaceId: p.workspaceId,
        from: body.from,
        to: body.to,
        type: body.type,
        properties: body.properties ?? {},
      });
      reply.code(201);
      return envelope(edge);
    },
  );

  app.get(
    '/v1/edges',
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['type'],
          additionalProperties: false,
          properties: { type: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      policy.assertCan(policyPrincipal(p), 'edge:read');
      const { type } = req.query as { type: string };
      return envelope(await graph.edgesByType(p.workspaceId, type));
    },
  );

  // --- NovaQL query ---
  app.post(
    '/v1/query',
    {
      schema: {
        body: {
          type: 'object',
          required: ['query'],
          additionalProperties: false,
          properties: { query: { type: 'string' } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      const body = req.body as { query: string };
      const ctx = makeContext(p.accountId, systemClock);
      return envelope(await executor.run(p.workspaceId, body.query, ctx));
    },
  );

  // --- CRDT documents (PRD §6.2, §7) ---
  app.get('/v1/docs/:docId', async (req) => {
    requirePrincipal(req);
    const { docId } = req.params as { docId: string };
    const { doc, throughSeq } = await crdt.load(docId);
    return envelope({ docId, state: b64encode(encodeState(doc)), throughSeq });
  });

  app.post(
    '/v1/docs/:docId/ops',
    {
      schema: {
        body: {
          type: 'object',
          required: ['op', 'clientId'],
          additionalProperties: false,
          properties: { op: { type: 'string' }, clientId: { type: 'string' } },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const { docId } = req.params as { docId: string };
      const body = req.body as { op: string; clientId: string };
      const stored = await crdt.commit({
        workspaceId: p.workspaceId,
        docId,
        op: b64decode(body.op),
        clientId: body.clientId,
      });
      reply.code(201);
      return envelope({ ...stored, op: b64encode(stored.op) });
    },
  );

  app.get('/v1/docs/:docId/ops', async (req) => {
    requirePrincipal(req);
    const { docId } = req.params as { docId: string };
    const since = Number((req.query as { since?: string }).since ?? 0);
    const ops = await store.listOps(docId, Number.isFinite(since) ? since : 0);
    return envelope(ops.map((o) => ({ ...o, op: b64encode(o.op) })));
  });

  // --- temporal / time-travel (PRD §7) ---
  app.get('/v1/docs/:docId/history', async (req) => {
    requirePrincipal(req);
    const { docId } = req.params as { docId: string };
    return envelope(await temporal.history(docId));
  });

  app.get('/v1/docs/:docId/at/:version', async (req) => {
    requirePrincipal(req);
    const { docId, version } = req.params as { docId: string; version: string };
    const doc = await temporal.asOfVersion(docId, Number(version));
    return envelope({ docId, version: Number(version), state: b64encode(encodeState(doc)) });
  });

  app.post(
    '/v1/docs/:docId/restore',
    {
      schema: {
        body: {
          type: 'object',
          required: ['version', 'clientId'],
          additionalProperties: false,
          properties: { version: { type: 'integer' }, clientId: { type: 'string' } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      policy.assertCan(policyPrincipal(p), 'node:update');
      const { docId } = req.params as { docId: string };
      const body = req.body as { version: number; clientId: string };
      const restored = await temporal.restoreText(p.workspaceId, docId, body.version, body.clientId);
      return envelope({ restored: restored !== null });
    },
  );
}
