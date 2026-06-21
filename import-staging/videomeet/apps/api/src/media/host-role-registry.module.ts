import { Global, Module } from '@nestjs/common';
import { HOST_ROLE_PORT, HostRoleRegistry } from './host-role.port.js';

/**
 * Feature 028 (T11) — the @Global host-role broker module. Provides the SINGLETON
 * {@link HostRoleRegistry} (and binds it as HOST_ROLE_PORT) so BOTH the media plane
 * (MediaService consumes HOST_ROLE_PORT) and the meetings plane (HostGrantService
 * registers itself as the real delegate at onModuleInit) inject the SAME instance
 * WITHOUT importing each other's feature module — breaking the meetings↔media cycle
 * (the @Global registry / IntegrationEventBus self-registration precedent). The
 * default delegate is null → `resolvesToHost` returns false (media works standalone).
 */
@Global()
@Module({
  providers: [
    HostRoleRegistry,
    { provide: HOST_ROLE_PORT, useExisting: HostRoleRegistry },
  ],
  exports: [HostRoleRegistry, HOST_ROLE_PORT],
})
export class HostRoleRegistryModule {}
