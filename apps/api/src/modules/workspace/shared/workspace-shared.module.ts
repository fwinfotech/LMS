import { Module } from '@nestjs/common';
import { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { PolicyService } from '@repo/permissions';

import { NOVAFLOW_AUDIT_SERVICE, NOVAFLOW_POOL, POLICY_SERVICE } from '../workspace.tokens';
import { WorkspaceDbModule } from './workspace-db.module';
import { WorkspaceExceptionFilter } from './workspace-exception.filter';
import { WorkspacePrincipalGuard } from './workspace-principal.guard';

/**
 * Shared workspace plumbing (Task 6 / M9) imported by every ported feature module: the search_path pool
 * + session/membership stores (WorkspaceDbModule), the principal guard, the NovaFlow exception filter, one
 * stateless PolicyService (POLICY_SERVICE), and the CONCRETE @repo/audit AuditService (NOVAFLOW_AUDIT_SERVICE —
 * single-arg append + pseudonymizeSubject, used by the compliance suite; distinct from the tx-scoped AUDIT_PORT).
 */
@Module({
  imports: [WorkspaceDbModule],
  providers: [
    WorkspacePrincipalGuard,
    WorkspaceExceptionFilter,
    { provide: POLICY_SERVICE, useValue: new PolicyService() },
    { provide: NOVAFLOW_AUDIT_SERVICE, useFactory: (pool: Pool) => new AuditService(pool), inject: [NOVAFLOW_POOL] },
  ],
  exports: [WorkspaceDbModule, WorkspacePrincipalGuard, WorkspaceExceptionFilter, POLICY_SERVICE, NOVAFLOW_AUDIT_SERVICE],
})
export class WorkspaceSharedModule {}
