import { Module } from '@nestjs/common';
import { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';

import { AuditServiceAdapter } from '../shared/audit-port';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { AUDIT_PORT, NOVAFLOW_POOL } from '../workspace.tokens';
import { AuditController } from './audit.controller';

/**
 * Workspace audit-ledger module (Task 6 / M10). AUDIT_PORT wraps the real hash-chained @repo/audit
 * AuditService on the shared search_path pool — the same adapter the Fastify sync-server used at its
 * composition root. Exported so mutating feature modules can append to the chain in their own tx.
 */
@Module({
  imports: [WorkspaceSharedModule],
  controllers: [AuditController],
  providers: [
    {
      provide: AUDIT_PORT,
      useFactory: (pool: Pool) => new AuditServiceAdapter(new AuditService(pool)),
      inject: [NOVAFLOW_POOL],
    },
  ],
  exports: [AUDIT_PORT],
})
export class WorkspaceAuditModule {}
