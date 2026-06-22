import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { RbacModule } from '../rbac/rbac.module';
import {
  IDENTITY_VERIFICATION_PORT,
  MockIdentityVerificationAdapter,
} from './identity-verification.port';
import { RightsRequestService } from './rights-request.service';
import { RightsRequestAdminController } from './rights-request-admin.controller';
import { RightsRequestOverdueSweeper } from './rights-request-overdue.sweeper';

/**
 * Feature 021 — the data-principal rights portal (DPDP s.13/s.14 rights lifecycle). A
 * SIBLING module that OWNS the rights-request lifecycle. It does NOT extend or import
 * ConsentModule (cycle risk); it reuses the AuditRecorder (AuditModule, the live 009
 * hash-chained store), the @OrgScoped/TenantPrismaService + @RequirePermission pattern
 * (RbacModule), and the 020 ErasureOrchestratorService injected directly from the @Global
 * ErasureModule (so an ERASURE fulfilment reaches the real DPDP s.12 executor — no
 * ErasureModule import here, no cycle).
 *
 * The overdue sweeper is a SINGLETON (raw PRISMA) registered here; under NODE_ENV=test
 * the AppModule omits ScheduleModule so the @Cron never ticks — tests invoke
 * markOverdueDue() directly (Article X).
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule],
  controllers: [RightsRequestAdminController],
  providers: [
    RightsRequestService,
    RightsRequestOverdueSweeper,
    MockIdentityVerificationAdapter,
    {
      provide: IDENTITY_VERIFICATION_PORT,
      useExisting: MockIdentityVerificationAdapter,
    },
  ],
})
export class RightsModule {}
