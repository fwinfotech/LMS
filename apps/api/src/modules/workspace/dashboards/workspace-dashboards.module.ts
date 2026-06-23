import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { DashboardsController } from './dashboards.controller';

/**
 * Dashboards module (Task 6 / M11, blueprint group 8): dashboard CRUD + widgets + clone + share + resolve
 * (049). Reuses GRAPH_SERVICE, AUDIT_PORT, and POLICY_SERVICE (shared) — no new providers.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceAuditModule],
  controllers: [DashboardsController],
})
export class WorkspaceDashboardsModule {}
