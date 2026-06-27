import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { WorkspaceProvisioningModule } from '../identity/workspace-provisioning.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { InviteAcceptController } from './invite-accept.controller';
import { MembersController } from './members.controller';

/**
 * Member & invitation module (Task 6 / M11, blueprint group 6): member list/role/remove/invite (authed)
 * + the PUBLIC invite-accept route. Reuses WORKSPACE_MEMBERSHIPS (shared), GRAPH_SERVICE, AUDIT_PORT — no
 * new providers.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceAuditModule, WorkspaceProvisioningModule],
  controllers: [MembersController, InviteAcceptController],
})
export class WorkspaceMembersModule {}
