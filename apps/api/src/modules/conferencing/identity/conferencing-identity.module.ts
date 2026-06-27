import { Module } from '@nestjs/common';

import { ProvisionerRegistryModule } from '../../identity/provisioner-registry.module';
import { ConferencingAccountLinker } from './conferencing-account-linker';

/**
 * 091: provides the conferencing→identity provisioning adapter. Imports only the dependency-free
 * `ProvisionerRegistryModule` (the shared registry the identity module fills at init) — PRISMA is global —
 * so this stays decoupled from the identity module's graph (no cycle).
 */
@Module({
  imports: [ProvisionerRegistryModule],
  providers: [ConferencingAccountLinker],
  exports: [ConferencingAccountLinker],
})
export class ConferencingIdentityModule {}
