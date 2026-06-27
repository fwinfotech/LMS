import { Module } from '@nestjs/common';

import { ProductProvisionerRegistry } from './product-provisioner.registry';

/**
 * Dependency-free module holding the cross-product provisioner registry — imported by BOTH the identity
 * module (which fills it at init) and each product module (which reads it), so neither drags the other's
 * graph in. Mirrors `ProviderRegistryModule` (the resolver-registry precedent from 072).
 */
@Module({
  providers: [ProductProvisionerRegistry],
  exports: [ProductProvisionerRegistry],
})
export class ProvisionerRegistryModule {}
