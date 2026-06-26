import { Module } from '@nestjs/common';
import type { GraphService } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { systemClock } from '@repo/novaflow-shared-kernel';
import type { PolicyService } from '@repo/permissions';
import { loadStorageConfig, MemoryStorageAdapter, S3StorageAdapter, type StorageConfig, type StoragePort } from '@repo/storage';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import type { AuditPort } from '../shared/audit-port';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import {
  ATTACHMENTS_SERVICE,
  AUDIT_PORT,
  GRAPH_SERVICE,
  NOVAFLOW_POOL,
  POLICY_SERVICE,
  STORAGE_CONFIG,
  STORAGE_PORT,
} from '../workspace.tokens';
import { AttachmentReaper } from './attachment-reaper.service';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';

/**
 * Attachments module (Task 6 / M11, blueprint group 10): the five attachment routes over the ported
 * AttachmentsService. New providers: STORAGE_CONFIG (env-only, FR-018), STORAGE_PORT (a MemoryStorageAdapter
 * in tests / when unconfigured, else S3), ATTACHMENTS_SERVICE. Reuses GRAPH_SERVICE/AUDIT_PORT/POLICY_SERVICE.
 * The pending-upload reaper (FR-017) runs as the env-guarded AttachmentReaper over STORAGE_CONFIG.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceAuditModule],
  controllers: [AttachmentsController],
  providers: [
    AttachmentReaper,
    { provide: STORAGE_CONFIG, useFactory: () => loadStorageConfig() },
    {
      provide: STORAGE_PORT,
      useFactory: (config: StorageConfig) =>
        process.env.NODE_ENV === 'test' || !config.accessKeyId ? new MemoryStorageAdapter() : new S3StorageAdapter(config),
      inject: [STORAGE_CONFIG],
    },
    {
      provide: ATTACHMENTS_SERVICE,
      useFactory: (pool: Pool, graph: GraphService, storage: StoragePort, audit: AuditPort, policy: PolicyService, config: StorageConfig) =>
        new AttachmentsService({ pool, graph, storage, audit, policy, config, clock: systemClock }),
      inject: [NOVAFLOW_POOL, GRAPH_SERVICE, STORAGE_PORT, AUDIT_PORT, POLICY_SERVICE, STORAGE_CONFIG],
    },
  ],
})
export class WorkspaceAttachmentsModule {}
