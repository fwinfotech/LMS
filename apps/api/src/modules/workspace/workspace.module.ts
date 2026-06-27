import { Module } from '@nestjs/common';

import { WorkspaceActivityModule } from './activity/activity.module';
import { WorkspaceAdminModule } from './admin/workspace-admin.module';
import { WorkspaceAnalyticsModule } from './analytics/workspace-analytics.module';
import { WorkspaceApiKeysModule } from './api-keys/workspace-api-keys.module';
import { WorkspaceAttachmentsModule } from './attachments/workspace-attachments.module';
import { WorkspaceAuditModule } from './audit/audit.module';
import { WorkspaceAuthModule } from './auth/workspace-auth.module';
import { WorkspaceCollaborationModule } from './collaboration/workspace-collaboration.module';
import { ConflictModule } from './conflicts/conflict.module';
import { WorkspaceDashboardsModule } from './dashboards/workspace-dashboards.module';
import { WorkspaceDiscoveryModule } from './discovery/workspace-discovery.module';
import { WorkspaceDocModule } from './docs/workspace-doc.module';
import { WorkspaceDsarModule } from './dsar/workspace-dsar.module';
import { WorkspaceErasureModule } from './erasure/workspace-erasure.module';
import { WorkspaceExportModule } from './export/workspace-export.module';
import { WorkspaceNodeModule } from './graph/workspace-node.module';
import { WorkspaceIdentityLinkModule } from './identity/workspace-identity-link.module';
import { WorkspaceLegalHoldModule } from './legal-hold/workspace-legal-hold.module';
import { WorkspaceMembersModule } from './members/workspace-members.module';
import { WorkspaceMonetizationModule } from './monetization/workspace-monetization.module';
import { WorkspaceNotificationsModule } from './notifications/workspace-notifications.module';
import { WorkspacePresenceModule } from './presence/workspace-presence.module';
import { WorkspaceRetentionModule } from './retention/workspace-retention.module';
import { WorkspaceScimModule } from './scim/workspace-scim.module';
import { WorkspaceShareModule } from './share/workspace-share.module';
import { WorkspaceSsoModule } from './sso/workspace-sso.module';

/**
 * Parent module for the ported NovaFlow workspace domain (Task 6). One namespaced family inside
 * apps/api so the port reuses Lumen's global NestJS infrastructure instead of a second app. M9 lands
 * the shared plumbing (WorkspaceDbModule + principal guard + envelope passthrough + exception filter)
 * and the first proving feature (ConflictModule). M10/M11 add the remaining route groups as sibling
 * sub-modules under this parent. NovaFlow controllers keep their literal /v1/* paths (VERSION_NEUTRAL).
 */
@Module({
  imports: [
    WorkspaceIdentityLinkModule,
    ConflictModule,
    WorkspaceAuditModule,
    WorkspaceActivityModule,
    WorkspaceNodeModule,
    WorkspaceDocModule,
    WorkspacePresenceModule,
    WorkspaceAnalyticsModule,
    WorkspaceDiscoveryModule,
    WorkspaceExportModule,
    WorkspaceAuthModule,
    WorkspaceMembersModule,
    WorkspaceApiKeysModule,
    WorkspaceDashboardsModule,
    WorkspaceNotificationsModule,
    WorkspaceAttachmentsModule,
    WorkspaceCollaborationModule,
    WorkspaceAdminModule,
    WorkspaceSsoModule,
    WorkspaceScimModule,
    WorkspaceLegalHoldModule,
    WorkspaceDsarModule,
    WorkspaceErasureModule,
    WorkspaceRetentionModule,
    WorkspaceShareModule,
    WorkspaceMonetizationModule,
  ],
})
export class WorkspaceModule {}
