import { Module } from '@nestjs/common';

import { WorkspaceDbModule } from './workspace-db.module';
import { WorkspaceExceptionFilter } from './workspace-exception.filter';
import { WorkspacePrincipalGuard } from './workspace-principal.guard';

/**
 * Shared workspace plumbing (Task 6 / M9) imported by every ported feature module: the search_path pool
 * + session/membership stores (WorkspaceDbModule), the principal guard, and the NovaFlow exception
 * filter. Exporting the guard + filter lets feature controllers reference them via @UseGuards /
 * @UseFilters with a single instance, on the one shared pool.
 */
@Module({
  imports: [WorkspaceDbModule],
  providers: [WorkspacePrincipalGuard, WorkspaceExceptionFilter],
  exports: [WorkspaceDbModule, WorkspacePrincipalGuard, WorkspaceExceptionFilter],
})
export class WorkspaceSharedModule {}
