import { Module } from '@nestjs/common';

import { ProvisionerRegistryModule } from '../../identity/provisioner-registry.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { WorkspaceAccountLinker } from './workspace-account-linker';

/**
 * 092: provides the workspace→identity provisioning adapter. Imports only the dependency-free
 * `ProvisionerRegistryModule` (the shared registry the identity module fills at init) + the workspace shared
 * module (for `NOVAFLOW_POOL`) — deliberately NOT `IdentityModule` (which would drag `AuthModule` into the
 * workspace + its standalone harness), the same isolation `WorkspaceIdentityLinkModule` keeps.
 */
@Module({
  imports: [ProvisionerRegistryModule, WorkspaceSharedModule],
  providers: [WorkspaceAccountLinker],
  exports: [WorkspaceAccountLinker],
})
export class WorkspaceProvisioningModule {}
