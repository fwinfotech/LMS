import { Module } from '@nestjs/common';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { LegalHoldController } from './legal-hold.controller';

/**
 * Legal-hold module (Task 6 / M11, blueprint group 15) — the FIRST compliance group: it ports compliance-pg
 * once (the shared PgLegalHoldStore/PgComplianceAudit/… reused by dsar/erasure/retention) and reuses the
 * shared NOVAFLOW_AUDIT_SERVICE (concrete @repo/audit AuditService). No new providers beyond the shared module.
 */
@Module({
  imports: [WorkspaceSharedModule],
  controllers: [LegalHoldController],
})
export class WorkspaceLegalHoldModule {}
