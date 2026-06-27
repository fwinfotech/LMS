import { Module } from '@nestjs/common';

import { ProviderResolverRegistry } from './application/provider-resolver.registry';

/**
 * Lightweight, dependency-free module that owns the shared {@link ProviderResolverRegistry} singleton.
 * Kept separate from `IdentityModule` (which pulls in `AuthModule` for its guarded controller) so that a
 * product module can register its resolver by importing ONLY this — without dragging auth into, e.g., the
 * workspace module and its standalone test harness.
 */
@Module({
  providers: [ProviderResolverRegistry],
  exports: [ProviderResolverRegistry],
})
export class ProviderRegistryModule {}
