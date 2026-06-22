import { Module } from '@nestjs/common';

import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { WorkspaceSchedulingModule } from '../scheduling/workspace-scheduling.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { AnalyticsController } from './analytics.controller';

/**
 * NovaFlow analytics module (Task 6 / M11): CPM + board over the shared GraphService + SchedulingService.
 * Read-only — no providers of its own; reuses WorkspaceGraphModule (GRAPH_SERVICE) and the shared
 * WorkspaceSchedulingModule (SCHEDULING_SERVICE).
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceSchedulingModule],
  controllers: [AnalyticsController],
})
export class WorkspaceAnalyticsModule {}
