import { EdgeTypeRegistry, GraphService, NodeTypeRegistry, PgEdgeRepository, PgNodeRepository, RECOGNIZED_EDGE_TYPES, SYSTEM_NODE_TYPES } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';

import { SyncEngine, type SyncEngineDeps } from './sync-engine';

/** A GraphService + SyncEngine over a real pool with connector node + edge types registered. */
export function makeConnectorHarness(pool: Pool, opts: Partial<SyncEngineDeps> = {}) {
  const nodeTypes = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
  for (const name of ['GithubIssue', 'GithubPullRequest', 'SlackMessage', 'CalendarEvent']) {
    nodeTypes.register({ name, properties: {} });
  }
  const edgeTypes = new EdgeTypeRegistry([...RECOGNIZED_EDGE_TYPES, 'closes']);
  const graph = new GraphService({ nodes: new PgNodeRepository(pool), edges: new PgEdgeRepository(pool), nodeTypes, edgeTypes });
  const engine = new SyncEngine({
    pool,
    graph,
    fetcher: opts.fetcher ?? (async () => ({ status: 200, body: '[]' })),
    resolver: opts.resolver ?? (async () => ['93.184.216.34']),
    ...(opts.wallClockMs ? { wallClockMs: opts.wallClockMs } : {}),
  });
  return { graph, engine, nodeTypes };
}
