import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { PublicShareController } from './public-share.controller';
import { ShareController } from './share.controller';
import { ShareContext } from './share-context';

/**
 * Sharing module (Task 6 / M11, blueprint group 19): authed share CRUD + the PUBLIC guest/intake/embed
 * token routes (055). ShareContext holds the share-local graph (with the `comment_on` edge, leaving the
 * shared registry untouched) + the share repos + token resolvers. Reuses NOVAFLOW_POOL + AUDIT_PORT.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceAuditModule],
  controllers: [ShareController, PublicShareController],
  providers: [ShareContext],
})
export class WorkspaceShareModule {}
