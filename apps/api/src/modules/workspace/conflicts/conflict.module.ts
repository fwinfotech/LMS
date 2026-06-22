import { Module } from '@nestjs/common';
import { ConflictService } from '@repo/conflicts';
import { PgConflictStore } from '@repo/conflicts-pg';
import type { Pool } from '@repo/novaflow-database';

import { WorkspaceDbModule } from '../shared/workspace-db.module';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { CONFLICT_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';
import { ConflictController } from './conflict.controller';

/**
 * Conflict-inbox feature module (Task 6 / M9 proof slice). ConflictService runs on the unified
 * novaflow-schema store (PgConflictStore on the shared search_path pool). The audit recorder is a
 * no-op for the proof slice; the full port wires @repo/audit via the sync-server's AuditServiceAdapter
 * pattern (resolution audit is covered by NovaFlow's own audit tests).
 */
@Module({
  imports: [WorkspaceDbModule],
  controllers: [ConflictController],
  providers: [
    WorkspacePrincipalGuard,
    WorkspaceExceptionFilter,
    {
      provide: CONFLICT_SERVICE,
      useFactory: (pool: Pool) =>
        new ConflictService({ store: new PgConflictStore(pool), audit: { record: () => undefined } }),
      inject: [NOVAFLOW_POOL],
    },
  ],
})
export class ConflictModule {}
