import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { Pool } from '@repo/novaflow-database';

import { ProviderResolverRegistry } from '../../identity/application/provider-resolver.registry';
import { ProviderRegistryModule } from '../../identity/provider-registry.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { NOVAFLOW_POOL } from '../workspace.tokens';
import { createWorkspaceAccountResolver } from './workspace-account-resolver';

/**
 * Wires the NovaFlow (`workspace`) account resolver into the identity link registry (integration
 * workstream A — second product). Imports ONLY the lightweight `ProviderRegistryModule` (the shared
 * registry singleton) + the workspace shared module for the pool — deliberately NOT `IdentityModule`,
 * which would drag `AuthModule` into the workspace and its standalone test harness. Registers the resolver
 * at init. Additive: no workspace behavior changes; this only lets a Lumen account link its NovaFlow
 * account via `POST /v1/identity/links` { provider: 'workspace' }.
 */
@Module({
  imports: [ProviderRegistryModule, WorkspaceSharedModule],
})
export class WorkspaceIdentityLinkModule implements OnModuleInit {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    // Explicit @Inject: a constructor mixing @Inject(SYMBOL) with a plain class param fails to inject the
    // plain one (NestJS metadata quirk) — it comes through undefined otherwise.
    @Inject(ProviderResolverRegistry) private readonly registry: ProviderResolverRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register('workspace', createWorkspaceAccountResolver(this.pool));
  }
}
