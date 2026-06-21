import { Global, Module } from '@nestjs/common';

import { PermissionsGuard } from './permissions.guard.js';
import { TenantPrismaService } from './tenant-prisma.service.js';

/**
 * T026 — RbacModule: the default-deny permission layer (research R8) and the
 * request-scoped tenant data access (research R9). The PermissionsGuard is
 * registered globally (APP_GUARD, after AuthGuard) in AppModule.
 */
@Global()
@Module({
  providers: [PermissionsGuard, TenantPrismaService],
  exports: [PermissionsGuard, TenantPrismaService],
})
export class RbacModule {}
