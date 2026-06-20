import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../common/tokens';
import { AppConfigService } from '../../config/app-config.service';
import { AuthModule } from '../auth/auth.module';
import { ConsentModule } from '../consent/consent.module';
import { ERASURE_REPOSITORY } from '../consent/consent.tokens';
import type { ErasureRepository } from '../consent/domain/ports';
import { CompletenessService } from './application/completeness.service';
import { HeldErasureEscalationService } from './application/held-erasure-escalation.service';
import { CompletenessController } from './presentation/completeness.controller';

/**
 * DPDP erasure & export completeness (037, Art. VI/II/VII). Provides the completeness gate (read +
 * startup assertion, fail-closed), the held-erasure escalation sweep (SLA from config), and binds the
 * erased-subject-reference port (provided in ConsentModule). On boot it asserts coverage so a forgotten
 * registration fails fast in addition to `test:invariants:gate`.
 */
@Module({
  imports: [ConsentModule, AuthModule],
  controllers: [CompletenessController],
  providers: [
    CompletenessService,
    {
      provide: HeldErasureEscalationService,
      useFactory: (
        erasures: ErasureRepository,
        audit: AuditRecordPort,
        clock: Clock,
        config: AppConfigService,
      ) => new HeldErasureEscalationService(erasures, audit, clock, config.heldErasureSlaDays),
      inject: [ERASURE_REPOSITORY, AUDIT_RECORD, CLOCK, AppConfigService],
    },
  ],
  exports: [CompletenessService, HeldErasureEscalationService],
})
export class DataRightsCompletenessModule implements OnApplicationBootstrap {
  constructor(private readonly completeness: CompletenessService) {}

  // MUST be onApplicationBootstrap, NOT onModuleInit: feature modules register their SubjectData
  // provider+eraser in their own onModuleInit, which NestJS runs in dependency order — so an onModuleInit
  // assertion here fires before they've all registered and crashes boot (false "uncovered"). The bootstrap
  // hook runs after every module's onModuleInit, so the registry is complete when we assert.
  onApplicationBootstrap(): void {
    // Fail-closed startup assertion (FR-002/014): a manifest store with no registered provider+eraser
    // (and no declared exemption) blocks boot, so a forgotten registration never reaches production.
    const report = this.completeness.check();
    if (!report.ok) {
      const detail = JSON.stringify({
        uncovered: report.uncovered,
        orphanExemptions: report.orphanExemptions,
      });
      throw new Error(`DSR completeness check failed (037): ${detail}`);
    }
  }
}
