import { Module } from '@nestjs/common';
import { PolicyService } from '@repo/permissions';

import { POLICY_SERVICE } from '../workspace.tokens';
import { WorkspaceDbModule } from './workspace-db.module';
import { WorkspaceExceptionFilter } from './workspace-exception.filter';
import { WorkspacePrincipalGuard } from './workspace-principal.guard';

/**
 * Shared workspace plumbing (Task 6 / M9) imported by every ported feature module: the search_path pool
 * + session/membership stores (WorkspaceDbModule), the principal guard, the NovaFlow exception filter, and
 * one stateless PolicyService (POLICY_SERVICE — ShareScope / effective-read reuse it). Exporting these lets
 * feature controllers reference a single instance on the one shared pool.
 */
@Module({
  imports: [WorkspaceDbModule],
  providers: [
    WorkspacePrincipalGuard,
    WorkspaceExceptionFilter,
    { provide: POLICY_SERVICE, useValue: new PolicyService() },
  ],
  exports: [WorkspaceDbModule, WorkspacePrincipalGuard, WorkspaceExceptionFilter, POLICY_SERVICE],
})
export class WorkspaceSharedModule {}
