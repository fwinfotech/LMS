import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { ConsentGateGuard } from '../consent/presentation/consent-gate.guard';
import { TenancyModule } from '../tenants/tenancy.module';
import { GuardianConsentResolver } from './application/guardian-consent.resolver';
import { GuardianConsentService } from './application/guardian-consent.service';
import { GuardianLinkService } from './application/guardian-link.service';
import { MinorPolicyReader } from './application/minor-policy.reader';
import { MinorStatusService } from './application/minor-status.service';
import { GuardianContactChallengeSender } from './infrastructure/guardian-contact-challenge.sender';
import { MinorGuardianDataProvider } from './infrastructure/minor-guardian-data.provider';
import { PrismaGuardianChallengeRepository } from './infrastructure/prisma-guardian-challenge.repository';
import { PrismaGuardianConsentReaderAdapter } from './infrastructure/prisma-guardian-consent-reader.adapter';
import { PrismaGuardianLinkRepository } from './infrastructure/prisma-guardian-link.repository';
import { PrismaMinorDirectoryAdapter } from './infrastructure/prisma-minor-directory.adapter';
import {
  GUARDIAN_CHALLENGE_REPOSITORY,
  GUARDIAN_CHALLENGE_SENDER,
  GUARDIAN_CONSENT_READER,
  GUARDIAN_LINK_REPOSITORY,
  MINOR_DIRECTORY,
} from './minor-guardian.tokens';
import { AdultsOnlyGuard } from './presentation/adults-only.guard';
import { GuardianController } from './presentation/guardian.controller';
import { MinorStatusController } from './presentation/minor-status.controller';

/**
 * Minor & guardian consent (036, DPDP Art. VI/IV/V). DOB capture is consent-gated in 010's profile;
 * minor status is derived on read; guardian consent is recorded through 009's append-only ledger with
 * a HASHED guardian ref; the gate is extended via {@link GuardianConsentResolver}; DOB + links ride
 * 009's export/erasure registry. Banned categories are refused for minors unconditionally.
 */
@Module({
  imports: [AuthModule, ConsentModule, TenancyModule],
  controllers: [GuardianController, MinorStatusController],
  providers: [
    MinorStatusService,
    GuardianLinkService,
    GuardianConsentService,
    GuardianConsentResolver,
    MinorPolicyReader,
    AdultsOnlyGuard,
    MinorGuardianDataProvider,
    { provide: GUARDIAN_LINK_REPOSITORY, useClass: PrismaGuardianLinkRepository },
    { provide: GUARDIAN_CHALLENGE_REPOSITORY, useClass: PrismaGuardianChallengeRepository },
    { provide: GUARDIAN_CHALLENGE_SENDER, useClass: GuardianContactChallengeSender },
    { provide: MINOR_DIRECTORY, useClass: PrismaMinorDirectoryAdapter },
    { provide: GUARDIAN_CONSENT_READER, useClass: PrismaGuardianConsentReaderAdapter },
  ],
  exports: [MinorStatusService, GuardianConsentResolver, AdultsOnlyGuard],
})
export class MinorGuardianModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly dataProvider: MinorGuardianDataProvider,
    private readonly gate: ConsentGateGuard,
    private readonly resolver: GuardianConsentResolver,
  ) {}

  onModuleInit(): void {
    // Ride 009's export/erasure fan-out for DOB-derived links + guardian consents (FR-010).
    this.registry.registerProvider(this.dataProvider);
    this.registry.registerEraser(this.dataProvider);
    // Extend 009's consent gate to enforce guardian consent + the banned-category ban for minors (FR-005/006).
    this.gate.registerMinorResolver(this.resolver);
  }
}
