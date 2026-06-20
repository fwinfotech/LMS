import { AuditService } from '@novaflow/audit';
import type { Pool } from '@novaflow/database';
import { GraphService, NodeTypeRegistry, PgEdgeRepository, PgNodeRepository, SYSTEM_NODE_TYPES } from '@novaflow/graph-core';

import { FakeBillingAdapter } from './fake-adapter';
import { SubscriptionService } from './subscription-service';

/** Shared test wiring: a GraphService + SubscriptionService over a real pool with the Subscription node type. */
export function makeBillingHarness(pool: Pool, seatsInUse: (ws: string) => Promise<number> = async () => 0) {
  const nodeTypes = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
  nodeTypes.register({ name: 'Subscription', properties: { planTier: { type: 'string', required: true } } });
  const graph = new GraphService({ nodes: new PgNodeRepository(pool), edges: new PgEdgeRepository(pool), nodeTypes });
  const billing = new FakeBillingAdapter();
  const audit = new AuditService(pool);
  const subscriptions = new SubscriptionService({ pool, graph, billing, audit, seatsInUse });
  return { graph, billing, audit, subscriptions, nodeTypes };
}
