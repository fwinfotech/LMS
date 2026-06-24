import { Module } from '@nestjs/common';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { RetentionController } from './retention.controller';

/**
 * Retention module (Task 6 / M11, blueprint group 18) — closes the compliance suite: rule CRUD + manual
 * sweep (057 US5). Reuses compliance-pg (resolveScopeNodeIds/pgHoldChecker/tombstoneNode) + the shared
 * NOVAFLOW_AUDIT_SERVICE. The cross-workspace interval sweep job is a follow-up for apps/worker.
 */
@Module({
  imports: [WorkspaceSharedModule],
  controllers: [RetentionController],
})
export class WorkspaceRetentionModule {}
