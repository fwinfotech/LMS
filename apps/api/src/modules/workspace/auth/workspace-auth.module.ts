import { Module } from '@nestjs/common';
import { PgAttemptCounter } from '@repo/auth';
import type { Pool } from '@repo/novaflow-database';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceProvisioningModule } from '../identity/workspace-provisioning.module';
import { WorkspaceOptionalPrincipalGuard } from '../shared/workspace-principal.guard';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { NOVAFLOW_POOL, WORKSPACE_ATTEMPTS } from '../workspace.tokens';
import { AuthController } from './auth.controller';

/**
 * Auth module (Task 6 / M11, blueprint group 5): credential register/login/logout/refresh + me. Introduces
 * the durable WORKSPACE_ATTEMPTS rate-limit counter and the SOFT WorkspaceOptionalPrincipalGuard (anonymous
 * routes). Reuses WORKSPACE_SESSIONS (WorkspaceDbModule via shared) + AUDIT_PORT (WorkspaceAuditModule).
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceAuditModule, WorkspaceProvisioningModule],
  controllers: [AuthController],
  providers: [
    WorkspaceOptionalPrincipalGuard,
    { provide: WORKSPACE_ATTEMPTS, useFactory: (pool: Pool) => new PgAttemptCounter(pool), inject: [NOVAFLOW_POOL] },
  ],
})
export class WorkspaceAuthModule {}
