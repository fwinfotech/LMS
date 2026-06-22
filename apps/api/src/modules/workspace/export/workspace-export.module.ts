import { Module } from '@nestjs/common';

import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { WorkspaceSchedulingModule } from '../scheduling/workspace-scheduling.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { ExportController } from './export.controller';

/**
 * Dashboard/analytic CSV+PDF export module (Task 6 / M11, blueprint group 4): pure reads over the shared
 * GraphService + SchedulingService + @repo/reporting. No providers of its own.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceSchedulingModule],
  controllers: [ExportController],
})
export class WorkspaceExportModule {}
