import { Module } from '@nestjs/common';
import { AuthzService } from '@repo/authz';
import {
  EdgeTypeRegistry,
  GraphService,
  NodeTypeRegistry,
  PgEdgeRepository,
  PgNodeRepository,
  RECOGNIZED_EDGE_TYPES,
  SYSTEM_NODE_TYPES,
} from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { NovaqlExecutor } from '@repo/novaql';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import {
  AUTHZ_SERVICE,
  EDGE_REPO,
  EDGE_TYPE_REGISTRY,
  GRAPH_SERVICE,
  NODE_TYPE_REGISTRY,
  NOVAFLOW_POOL,
  NOVAQL_EXECUTOR,
} from '../workspace.tokens';

/**
 * Shared graph stack (Task 6 / M10 core), ported from the Fastify composition root. ONE NodeTypeRegistry
 * (SYSTEM_NODE_TYPES + ApiKey/Invitation/View/dashboard), ONE EdgeTypeRegistry, ONE edge repo shared by
 * GraphService AND AuthzService (the effective-permission engine), all on the M8 search_path pool.
 * Exported so every graph-touching feature module (nodes, dashboards, collaboration, …) injects the same
 * singletons — the central plumbing that unblocks the remaining route groups.
 */
@Module({
  imports: [WorkspaceSharedModule],
  providers: [
    {
      provide: NODE_TYPE_REGISTRY,
      useFactory: () => {
        const r = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
        r.register({ name: 'ApiKey', properties: { name: { type: 'string', required: true } } });
        r.register({ name: 'Invitation', properties: { email: { type: 'string', required: true } } });
        r.register({ name: 'View', properties: { name: { type: 'string', required: true } } });
        r.register({ name: 'dashboard', properties: { title: { type: 'string', required: true } } });
        return r;
      },
    },
    {
      provide: EDGE_TYPE_REGISTRY,
      useFactory: () =>
        new EdgeTypeRegistry([...RECOGNIZED_EDGE_TYPES, 'shared_with', 'dashboard_widget', 'dashboard_analytic']),
    },
    { provide: EDGE_REPO, useFactory: (pool: Pool) => new PgEdgeRepository(pool), inject: [NOVAFLOW_POOL] },
    {
      provide: GRAPH_SERVICE,
      useFactory: (pool: Pool, edges: PgEdgeRepository, nodeTypes: NodeTypeRegistry, edgeTypes: EdgeTypeRegistry) =>
        new GraphService({ nodes: new PgNodeRepository(pool), edges, nodeTypes, edgeTypes }),
      inject: [NOVAFLOW_POOL, EDGE_REPO, NODE_TYPE_REGISTRY, EDGE_TYPE_REGISTRY],
    },
    { provide: AUTHZ_SERVICE, useFactory: (edges: PgEdgeRepository) => new AuthzService(edges), inject: [EDGE_REPO] },
    { provide: NOVAQL_EXECUTOR, useFactory: (pool: Pool) => new NovaqlExecutor(pool), inject: [NOVAFLOW_POOL] },
  ],
  exports: [GRAPH_SERVICE, AUTHZ_SERVICE, NODE_TYPE_REGISTRY, EDGE_TYPE_REGISTRY, EDGE_REPO, NOVAQL_EXECUTOR],
})
export class WorkspaceGraphModule {}
