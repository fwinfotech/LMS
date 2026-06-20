import { Module } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { AuthModule } from '../auth/auth.module';
import { ConsentModule } from '../consent/consent.module';
import { DataRightsCompletenessModule } from '../data-rights-completeness/data-rights-completeness.module';
import { LegalHoldModule } from '../legal-hold/legal-hold.module';
import { OperatorRecoveryService } from './application/operator-recovery.service';
import type { RecoveryConfig } from './domain/ports';
import { PrismaOperatorGrantRepository } from './infrastructure/prisma-operator-grant.repository';
import { PrismaRecoveryResolutionRepository } from './infrastructure/prisma-recovery-resolution.repository';
import {
  PrismaDeadLetterSource,
  PrismaParkedDeliverySource,
  PrismaRecoverableRequestSource,
} from './infrastructure/prisma-recovery-sources';
import { PrismaReplayResendAdapter } from './infrastructure/prisma-replay-resend.adapter';
import { RecoveryDataRightsWorker } from './infrastructure/recovery-data-rights.worker';
import { RequestRetryAdapter } from './infrastructure/request-retry.adapter';
import {
  DEAD_LETTER_SOURCE,
  OPERATOR_GRANT_REPOSITORY,
  PARKED_DELIVERY_SOURCE,
  RECOVERABLE_REQUEST_SOURCE,
  RECOVERY_CONFIG,
  RECOVERY_RESOLUTION_REPOSITORY,
  REPLAY_RESEND_PORT,
  REQUEST_RETRY_PORT,
} from './operator-recovery.tokens';
import { OperatorAdminController } from './presentation/operator-admin.controller';
import { OperatorRecoveryController } from './presentation/operator-recovery.controller';
import { RecoveryOperatorGuard } from './presentation/recovery-operator.guard';

/**
 * Operator recovery console (053, Art. V/VII/IX/XIV). Surfaces and recovers the platform's parked work:
 * DLQ/outbox replay, webhook re-send, set-aside export/erasure retry, and legal hold — all gated to the
 * platform-operator authority and audited.
 *
 * It also CLOSES the 037 seam: `RecoveryDataRightsWorker` registers the single-owner outbox subscriber for
 * `DataExportRequested`/`ErasureRequested` (invoking the real `ExportFulfiller`/`ErasureExecutor` off the
 * request path, runOnce-idempotent) and schedules the held-erasure escalation sweep — wiring 037's
 * direct-call-only executors into the event-driven backbone.
 *
 * Imports: ConsentModule (`ExportFulfiller`/`ErasureExecutor` resume), LegalHoldModule (`LegalHoldService`
 * place/lift, the single erasure-gating hold), DataRightsCompletenessModule (`HeldErasureEscalationService`
 * sweep), AuthModule (`PolicyService`).
 */
@Module({
  imports: [AuthModule, ConsentModule, LegalHoldModule, DataRightsCompletenessModule],
  controllers: [OperatorRecoveryController, OperatorAdminController],
  providers: [
    OperatorRecoveryService,
    RecoveryOperatorGuard,
    RecoveryDataRightsWorker,
    { provide: OPERATOR_GRANT_REPOSITORY, useClass: PrismaOperatorGrantRepository },
    { provide: RECOVERY_RESOLUTION_REPOSITORY, useClass: PrismaRecoveryResolutionRepository },
    { provide: DEAD_LETTER_SOURCE, useClass: PrismaDeadLetterSource },
    { provide: PARKED_DELIVERY_SOURCE, useClass: PrismaParkedDeliverySource },
    { provide: RECOVERABLE_REQUEST_SOURCE, useClass: PrismaRecoverableRequestSource },
    { provide: REPLAY_RESEND_PORT, useClass: PrismaReplayResendAdapter },
    { provide: REQUEST_RETRY_PORT, useClass: RequestRetryAdapter },
    {
      provide: RECOVERY_CONFIG,
      useFactory: (config: AppConfigService): RecoveryConfig => ({
        bulkMax: config.recoveryBulkMax,
        resendRate: config.recoveryResendRate,
      }),
      inject: [AppConfigService],
    },
  ],
  exports: [OperatorRecoveryService, RecoveryDataRightsWorker],
})
export class OperatorRecoveryModule {}
