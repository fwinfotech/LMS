import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ConsentService } from './application/consent.service';
import { DataRightsService } from './application/data-rights.service';
import { ErasureExecutor } from './application/erasure-executor.service';
import { ExportFulfiller } from './application/export-fulfiller.service';
import { SubjectDataRegistry } from './application/subject-data.registry';
import {
  CONSENT_LEDGER,
  CONSENT_PURPOSE_REPOSITORY,
  CRYPTO_SHRED,
  DATA_EXPORT_REPOSITORY,
  ERASURE_REPOSITORY,
} from './consent.tokens';
import { AccountPiiAdapter } from './infrastructure/account-pii.adapter';
import { ConsentDataProvider } from './infrastructure/consent-data.provider';
import { CryptoShredService } from './infrastructure/crypto-shred.service';
import { ExportArtifactEraser } from './infrastructure/export-artifact.eraser';
import {
  PrismaConsentLedger,
  PrismaConsentPurposeRepository,
  PrismaDataExportRepository,
  PrismaErasureRepository,
} from './infrastructure/prisma-consent.repository';
import { ConsentController } from './presentation/consent.controller';
import { ConsentGateGuard } from './presentation/consent-gate.guard';
import { DataRightsController } from './presentation/data-rights.controller';

/** Consent & compliance / DPDP (009). Append-only ledger, consent gate, data-subject rights (Art. VI/XVIII). */
@Module({
  imports: [AuthModule],
  controllers: [ConsentController, DataRightsController],
  providers: [
    ConsentService,
    DataRightsService,
    ExportFulfiller,
    ErasureExecutor,
    ConsentGateGuard,
    SubjectDataRegistry,
    AccountPiiAdapter,
    ConsentDataProvider,
    ExportArtifactEraser,
    { provide: CONSENT_LEDGER, useClass: PrismaConsentLedger },
    { provide: CONSENT_PURPOSE_REPOSITORY, useClass: PrismaConsentPurposeRepository },
    { provide: DATA_EXPORT_REPOSITORY, useClass: PrismaDataExportRepository },
    { provide: ERASURE_REPOSITORY, useClass: PrismaErasureRepository },
    { provide: CRYPTO_SHRED, useClass: CryptoShredService },
  ],
  // ConsentService + the gate guard + crypto-shred port + subject-data registry are reused by
  // downstream features (010 profiles register their PII provider/eraser; 021/026 use the gate).
  exports: [ConsentService, ConsentGateGuard, CRYPTO_SHRED, SubjectDataRegistry],
})
export class ConsentModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly accountPii: AccountPiiAdapter,
    private readonly consentData: ConsentDataProvider,
    private readonly exportArtifacts: ExportArtifactEraser,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.consentData);
    this.registry.registerProvider(this.accountPii);
    this.registry.registerEraser(this.accountPii);
    this.registry.registerEraser(this.exportArtifacts);
  }
}
