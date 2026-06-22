import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { NodeController } from './node.controller';
import { WorkspaceGraphModule } from './workspace-graph.module';

/**
 * Core graph node module (Task 6 / M10): node CRUD + impact over the shared GraphService/AuthzService
 * (WorkspaceGraphModule), with append-only audit (WorkspaceAuditModule) atomic to each mutation.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceAuditModule],
  controllers: [NodeController],
})
export class WorkspaceNodeModule {}
