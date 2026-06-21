import type { GraphService } from '@novaflow/graph-core';
import type { PresenceStore } from '@novaflow/presence';
import { type Clock, envelope, RateLimitedError, systemClock } from '@novaflow/shared-kernel';
import type { FastifyInstance } from 'fastify';

import { authorize, requirePrincipal } from './guards';
import type { HeartbeatRateLimiter } from './presence-rate-limit';

export interface PresenceRouteDeps {
  presence: PresenceStore;
  graph: GraphService;
  limiter: HeartbeatRateLimiter;
  /** Expiry window for "is this viewer still present" (server-clock). */
  windowMs: number;
  clock?: Clock;
}

/**
 * Lightweight REST presence (052, US2). Three endpoints on a node:
 *   POST   /v1/nodes/:id/presence — heartbeat (create/refresh), returns current viewers
 *   GET    /v1/nodes/:id/presence — list current (unexpired) viewers
 *   DELETE /v1/nodes/:id/presence — explicit leave
 * Each gates on node:read AND verifies the node exists in the caller's workspace, so a heartbeat can
 * never reveal a node the principal cannot see and never targets a foreign/missing node (FR-017/FR-018).
 * last-seen is the SERVER clock, never client-supplied (clock-skew safety). The heartbeat is rate-
 * limited per principal (FR-020). Every response uses the `{ data, meta }` envelope; bad/forbidden/
 * cross-workspace input returns a machine-readable code, never a 500 (Art. IX / SC-009).
 */
export function registerPresenceRoutes(app: FastifyInstance, deps: PresenceRouteDeps): void {
  const { presence, graph, limiter, windowMs } = deps;
  const clock = deps.clock ?? systemClock;

  // Assert the node exists in the caller's workspace AND is readable; throws NotFound for a missing /
  // cross-workspace node (graph.getNode is workspace-scoped). Reused by all three verbs.
  const assertReadableNode = async (workspaceId: string, id: string): Promise<void> => {
    await graph.getNode(workspaceId, id); // throws NotFoundError if absent / cross-workspace
  };

  app.post('/v1/nodes/:id/presence', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const { id } = req.params as { id: string };
    await assertReadableNode(p.workspaceId, id);

    // Per-principal heartbeat rate limit (FR-020) — keyed by account + node.
    if (!limiter.allow(`${p.accountId}:${id}`, clock.now().getTime())) {
      throw new RateLimitedError('Heartbeat rate limit exceeded', { nodeId: id });
    }

    // last-seen is the SERVER clock, never a client value (clock-skew constraint).
    await presence.heartbeat(p.workspaceId, id, p.accountId, clock.now());
    const viewers = await presence.listActive(p.workspaceId, id, clock.now(), windowMs);
    return envelope(viewers.map((v) => ({ accountId: v.accountId, lastSeen: v.lastSeen })));
  });

  app.get('/v1/nodes/:id/presence', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const { id } = req.params as { id: string };
    await assertReadableNode(p.workspaceId, id);
    const viewers = await presence.listActive(p.workspaceId, id, clock.now(), windowMs);
    return envelope(viewers.map((v) => ({ accountId: v.accountId, lastSeen: v.lastSeen })));
  });

  app.delete('/v1/nodes/:id/presence', async (req, reply) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const { id } = req.params as { id: string };
    await assertReadableNode(p.workspaceId, id);
    await presence.leave(p.workspaceId, id, p.accountId);
    return reply.code(204).send();
  });
}
