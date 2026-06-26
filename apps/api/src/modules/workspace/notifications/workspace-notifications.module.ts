import { Module } from '@nestjs/common';
import type { GraphService } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import type { AuditPort } from '../shared/audit-port';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { AUDIT_PORT, GRAPH_SERVICE, NOTIFICATION_REPO, NOTIFICATION_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';
import { PgNotificationRepository } from './notification.repository';
import { NotificationService } from './notification.service';
import { NotificationDeliveryWorker } from './notification-delivery.service';
import { NotificationsController } from './notifications.controller';

/**
 * Notifications module (Task 6 / M11, blueprint group 9): the recipient's inbox + preferences + per-node
 * mute (051). Ports the local NotificationService + PgNotificationRepository into the workspace module;
 * resolveReadable is stubbed (the route surface never produces) and the optional audit reconciliation
 * (FR-030) is backed by AUDIT_PORT. The interval delivery worker stays out — it belongs in apps/worker.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceAuditModule],
  controllers: [NotificationsController],
  providers: [
    {
      provide: NOTIFICATION_REPO,
      useFactory: (pool: Pool, graph: GraphService) => new PgNotificationRepository(pool, graph),
      inject: [NOVAFLOW_POOL, GRAPH_SERVICE],
    },
    {
      provide: NOTIFICATION_SERVICE,
      useFactory: (pool: Pool, repo: PgNotificationRepository, audit: AuditPort) =>
        new NotificationService({
          pool,
          repo,
          resolveReadable: async () => new Set<string>(),
          audit: async (e) => {
            await audit.append(pool, { workspaceId: e.workspaceId, actorId: null, action: e.action, target: e.target });
          },
        }),
      inject: [NOVAFLOW_POOL, NOTIFICATION_REPO, AUDIT_PORT],
    },
    NotificationDeliveryWorker,
  ],
})
export class WorkspaceNotificationsModule {}
