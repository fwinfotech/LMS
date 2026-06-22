import { Module } from '@nestjs/common';
import type { GraphService } from '@repo/graph-core';
import { SchedulingService } from '@repo/scheduling';

import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { GRAPH_SERVICE, SCHEDULING_SERVICE } from '../workspace.tokens';

/**
 * Shared scheduling stack (Task 6 / M11): ONE read-only SchedulingService (CPM / critical-path) over the
 * shared GraphService. Exported so the analytics (cpm), discovery (schedule/what-if), and export groups all
 * inject the same instance. No pool/audit — every schedule is a pure read-time derivation over the graph.
 */
@Module({
  imports: [WorkspaceGraphModule],
  providers: [
    { provide: SCHEDULING_SERVICE, useFactory: (graph: GraphService) => new SchedulingService({ graph }), inject: [GRAPH_SERVICE] },
  ],
  exports: [SCHEDULING_SERVICE],
})
export class WorkspaceSchedulingModule {}
