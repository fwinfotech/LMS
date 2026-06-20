import { Module } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../common/tokens';
import { AppConfigService } from '../../config/app-config.service';
import { PolicyService } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { GradebookService } from './application/gradebook.service';
import type { GradebookReadPort } from './domain/read-models';
import { GRADEBOOK_READ_PORT } from './gradebook.tokens';
import { PrismaGradebookReadRepository } from './infrastructure/gradebook-read.repository';
import { GradebookController } from './presentation/gradebook.controller';

/**
 * Gradebook module (046). Read-side composition over existing tables — no new model. Binds the read
 * port to the Prisma read-replica adapter and constructs {@link GradebookService} via a factory so the
 * inactivity window (`GRADEBOOK_STALLED_DAYS`) is injected from validated config. The export audit uses
 * the global `AUDIT_RECORD` + `CLOCK` ports (CommonModule is @Global). Authz reuses `PolicyService`
 * from `AuthModule`.
 */
@Module({
  imports: [AuthModule],
  controllers: [GradebookController],
  providers: [
    { provide: GRADEBOOK_READ_PORT, useClass: PrismaGradebookReadRepository },
    {
      provide: GradebookService,
      inject: [GRADEBOOK_READ_PORT, AUDIT_RECORD, CLOCK, PolicyService, AppConfigService],
      useFactory: (
        reads: GradebookReadPort,
        audit: AuditRecordPort,
        clock: Clock,
        policy: PolicyService,
        config: AppConfigService,
      ) => new GradebookService(reads, audit, clock, policy, config.gradebookStalledDays),
    },
  ],
  exports: [GradebookService],
})
export class GradebookModule {}
