import { Module } from '@nestjs/common';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { DsarController } from './dsar.controller';

/**
 * DSAR module (Task 6 / M11, blueprint group 16): subject-access export (057 US3). Reuses the ported
 * PgComplianceGraph + the shared NOVAFLOW_AUDIT_SERVICE (concrete @repo/audit) — no new providers.
 */
@Module({
  imports: [WorkspaceSharedModule],
  controllers: [DsarController],
})
export class WorkspaceDsarModule {}
