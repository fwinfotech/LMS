import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { DocController } from './doc.controller';
import { WorkspaceCrdtModule } from './workspace-crdt.module';

/**
 * CRDT document + time-travel module (Task 6 / M10): doc load/commit/ops + history/as-of/restore over the
 * shared CrdtService/TemporalService (WorkspaceCrdtModule), with append-only audit atomic to each op.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceCrdtModule, WorkspaceAuditModule],
  controllers: [DocController],
})
export class WorkspaceDocModule {}
