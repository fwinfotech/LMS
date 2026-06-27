import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthService } from '../auth/application/auth.service';
import { AuthModule } from '../auth/auth.module';
import { ProductAccountLinkService } from './application/product-account-link.service';
import { IdentityController } from './presentation/identity.controller';
import { ProductProvisionerRegistry } from './product-provisioner.registry';
import { ProviderRegistryModule } from './provider-registry.module';
import { ProvisionerRegistryModule } from './provisioner-registry.module';

/**
 * Identity module (integration workstream A) — the cross-product account-linking seam. Owns the
 * `ProviderResolverRegistry` (exported so other products' modules can register their resolver) and the
 * linking service, and registers the built-in `conferencing` (VideoMeet) resolver at init. Additive: no
 * existing auth/identity behavior changes; this only adds the `product_account_link` join + its routes.
 */
@Module({
  imports: [AuthModule, ProviderRegistryModule, ProvisionerRegistryModule],
  controllers: [IdentityController],
  providers: [ProductAccountLinkService],
  exports: [ProductAccountLinkService, ProviderRegistryModule, ProvisionerRegistryModule],
})
export class IdentityModule implements OnModuleInit {
  constructor(
    private readonly links: ProductAccountLinkService,
    private readonly auth: AuthService,
    private readonly provisioners: ProductProvisionerRegistry,
  ) {}

  onModuleInit(): void {
    this.links.registerBuiltins();
    // 088: auto-link the caller to same-email, same-tenant product accounts on each LMS sign-in. Identity
    // depends on auth (never the reverse), so it registers the hook here — the `setSignInGate` pattern.
    // Best-effort: `autoLinkForCaller` is idempotent + never hijacks; AuthService swallows any failure.
    this.auth.setPostLoginHook((principal) => this.links.autoLinkForCaller(principal));
    // 091: fill the cross-product provisioner port so products can ensure a same-tenant LMS account + link
    // when they create a product account. A null tenant resolves to the bootstrap tenant.
    this.provisioners.register({
      ensureLinkedProductAccount: async (params) => {
        const tenantId = params.tenantId ?? (await this.links.ensureBootstrapTenant());
        return this.links.ensureLinkedProductAccount({
          tenantId,
          email: params.email,
          provider: params.provider,
          providerAccountId: params.providerAccountId,
        });
      },
    });
  }
}
