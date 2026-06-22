import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { EdgeController } from './edge.controller';
import { GrantController } from './grant.controller';
import { NodeController } from './node.controller';
import { QueryController } from './query.controller';
import { WorkspaceGraphModule } from './workspace-graph.module';

/**
 * Core graph module (Task 6 / M10): node CRUD + impact, edge create/list, the NovaQL query surface, and
 * fine-grained grants/effective-permission (056) over the shared GraphService/AuthzService/NovaqlExecutor
 * (WorkspaceGraphModule), with append-only audit (WorkspaceAuditModule) atomic to each mutation.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceAuditModule],
  controllers: [NodeController, EdgeController, QueryController, GrantController],
})
export class WorkspaceNodeModule {}
