import { Module } from '@nestjs/common';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { RetentionController } from './retention.controller';
import { RetentionSweeperJob } from './retention-sweeper.service';

/**
 * Retention module (Task 6 / M11, blueprint group 18) — closes the compliance suite: rule CRUD + manual
 * sweep (057 US5). Reuses compliance-pg (resolveScopeNodeIds/pgHoldChecker/tombstoneNode) + the shared
 * NOVAFLOW_AUDIT_SERVICE. The cross-workspace interval sweep runs as the env-guarded RetentionSweeperJob
 * (WORKSPACE_JOBS_ENABLED) over the same PgSweepStore the manual route uses.
 */
@Module({
  imports: [WorkspaceSharedModule],
  controllers: [RetentionController],
  providers: [RetentionSweeperJob],
})
export class WorkspaceRetentionModule {}
