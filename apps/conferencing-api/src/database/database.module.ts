import { Global, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createPrismaClient, PrismaClient } from '@repo/conferencing-db';

import { API_ENV, type ApiEnv, loadApiEnv } from '../config/env.js';

/** Injection token for the raw PrismaClient (account-owned models, system work). */
export const PRISMA = Symbol('PRISMA');

/**
 * Global database module. Provides the validated environment (fail-fast,
 * T015) and the single PrismaClient instance. Tenant-owned models must be
 * accessed through the tenant-scoped client built by the RBAC guard chain
 * (rbac/tenant-prisma.service.ts), never through this raw client — except
 * for system work (sweepers, audit recording, auth) that is inherently
 * cross-tenant or account-owned.
 */
@Global()
@Module({
  providers: [
    { provide: API_ENV, useFactory: (): ApiEnv => loadApiEnv() },
    {
      provide: PRISMA,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): PrismaClient =>
        createPrismaClient({ connectionString: env.databaseUrl }),
    },
    {
      provide: 'PRISMA_SHUTDOWN',
      inject: [PRISMA],
      useFactory: (prisma: PrismaClient): OnApplicationShutdown => ({
        onApplicationShutdown: async () => {
          await prisma.$disconnect();
        },
      }),
    },
  ],
  exports: [API_ENV, PRISMA],
})
export class DatabaseModule {}
