import { Module } from '@nestjs/common';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { SsoController } from './sso.controller';

/**
 * SSO module (Task 6 / M11, blueprint group 13): PUBLIC SAML/OIDC sign-in callbacks + SP metadata (057).
 * Reuses NOVAFLOW_POOL + WORKSPACE_SESSIONS (WorkspaceDbModule via shared) + AUDIT_PORT. The directory +
 * replay store are per-request (PgSsoDirectory/PgReplayStore over the pool) — no new providers. @repo/sso
 * already exists in the monorepo, so no package porting was needed.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceAuditModule],
  controllers: [SsoController],
})
export class WorkspaceSsoModule {}
