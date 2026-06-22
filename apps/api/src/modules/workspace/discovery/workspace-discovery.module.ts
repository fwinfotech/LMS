import { Module } from '@nestjs/common';
import type { Pool } from '@repo/novaflow-database';
import { PgSearchAdapter, SearchService } from '@repo/search';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { WorkspaceSchedulingModule } from '../scheduling/workspace-scheduling.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { NOVAFLOW_POOL, SEARCH_SERVICE } from '../workspace.tokens';
import { DiscoveryController } from './discovery.controller';
import { PublicViewController } from './public-view.controller';
import { ViewResolver } from './view-resolver';
import { ViewSharesController } from './view-shares.controller';
import { WipLimitsController } from './wip-limits.controller';

/**
 * Discovery module (Task 6 / M11, blueprint group 3a): search + roll-ups + scheduling + delivery analytics
 * reads, plus the WIP-limit config surface. Introduces SEARCH_SERVICE (PgSearchAdapter on the M8 pool);
 * reuses GRAPH_SERVICE, SCHEDULING_SERVICE and AUDIT_PORT (wip PUT).
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceSchedulingModule, WorkspaceAuditModule],
  controllers: [DiscoveryController, WipLimitsController, ViewSharesController, PublicViewController],
  providers: [
    ViewResolver,
    {
      provide: SEARCH_SERVICE,
      useFactory: (pool: Pool) => new SearchService(new PgSearchAdapter(pool)),
      inject: [NOVAFLOW_POOL],
    },
  ],
})
export class WorkspaceDiscoveryModule {}
