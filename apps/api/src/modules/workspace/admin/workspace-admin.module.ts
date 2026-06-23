import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { AdminController } from './admin.controller';

/**
 * Admin Console module (Task 6 / M11, blueprint group 12): session list/revoke + SSO/SCIM connection
 * management + SCIM-token rotation. Raw SQL over the existing tables; reuses NOVAFLOW_POOL + AUDIT_PORT —
 * no new providers.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceAuditModule],
  controllers: [AdminController],
})
export class WorkspaceAdminModule {}
