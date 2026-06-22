import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { ApiKeysController } from './api-keys.controller';

/**
 * API-key module (Task 6 / M11, blueprint group 7): create/list/revoke API keys as ApiKey graph nodes.
 * Reuses GRAPH_SERVICE + AUDIT_PORT + the assertRole gate — no new providers.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceAuditModule],
  controllers: [ApiKeysController],
})
export class WorkspaceApiKeysModule {}
