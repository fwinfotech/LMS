import { Module } from '@nestjs/common';
import { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { NOVAFLOW_POOL, SCIM_AUDIT_SERVICE } from '../workspace.tokens';
import { ScimController } from './scim.controller';
import { ScimAuthGuard } from './scim.filter';

/**
 * SCIM 2.0 module (Task 6 / M11, blueprint group 14): the exception to the standard conventions — its own
 * auth seam (ScimAuthGuard, NOT WorkspacePrincipalGuard), its own error schema (ScimExceptionFilter, NOT the
 * envelope), and the RAW @repo/audit AuditService (SCIM_AUDIT_SERVICE, single-arg append) — the per-request
 * PgScimStore + Scim{User,Group}Service are built in the controller, bound to the token's workspace.
 */
@Module({
  imports: [WorkspaceSharedModule],
  controllers: [ScimController],
  providers: [
    ScimAuthGuard,
    { provide: SCIM_AUDIT_SERVICE, useFactory: (pool: Pool) => new AuditService(pool), inject: [NOVAFLOW_POOL] },
  ],
})
export class WorkspaceScimModule {}
