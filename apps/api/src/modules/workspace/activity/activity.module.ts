import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { ActivityController } from './activity.controller';

/**
 * Workspace activity-feed module (Task 6 / M10). Read-only; reuses AUDIT_PORT (from WorkspaceAuditModule)
 * + the shared search_path pool — no new providers, the pattern compounding as feature groups land.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceAuditModule],
  controllers: [ActivityController],
})
export class WorkspaceActivityModule {}
