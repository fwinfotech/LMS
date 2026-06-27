import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ProductAccountLinkService } from './application/product-account-link.service';
import { IdentityController } from './presentation/identity.controller';
import { ProviderRegistryModule } from './provider-registry.module';

/**
 * Identity module (integration workstream A) — the cross-product account-linking seam. Owns the
 * `ProviderResolverRegistry` (exported so other products' modules can register their resolver) and the
 * linking service, and registers the built-in `conferencing` (VideoMeet) resolver at init. Additive: no
 * existing auth/identity behavior changes; this only adds the `product_account_link` join + its routes.
 */
@Module({
  imports: [AuthModule, ProviderRegistryModule],
  controllers: [IdentityController],
  providers: [ProductAccountLinkService],
  exports: [ProductAccountLinkService, ProviderRegistryModule],
})
export class IdentityModule implements OnModuleInit {
  constructor(private readonly links: ProductAccountLinkService) {}

  onModuleInit(): void {
    this.links.registerBuiltins();
  }
}
