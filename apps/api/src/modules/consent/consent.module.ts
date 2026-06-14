import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ConsentService } from './application/consent.service';
import { DataRightsService } from './application/data-rights.service';
import { ErasureExecutor } from './application/erasure-executor.service';
import { ExportFulfiller } from './application/export-fulfiller.service';
import {
  CONSENT_LEDGER,
  CONSENT_PURPOSE_REPOSITORY,
  CRYPTO_SHRED,
  DATA_EXPORT_REPOSITORY,
  ERASURE_REPOSITORY,
  SUBJECT_DATA_ERASERS,
  SUBJECT_DATA_PROVIDERS,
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
    AccountPiiAdapter,
    ConsentDataProvider,
    ExportArtifactEraser,
    { provide: CONSENT_LEDGER, useClass: PrismaConsentLedger },
    { provide: CONSENT_PURPOSE_REPOSITORY, useClass: PrismaConsentPurposeRepository },
    { provide: DATA_EXPORT_REPOSITORY, useClass: PrismaDataExportRepository },
    { provide: ERASURE_REPOSITORY, useClass: PrismaErasureRepository },
    { provide: CRYPTO_SHRED, useClass: CryptoShredService },
    {
      provide: SUBJECT_DATA_PROVIDERS,
      useFactory: (consent: ConsentDataProvider, account: AccountPiiAdapter) => [consent, account],
      inject: [ConsentDataProvider, AccountPiiAdapter],
    },
    {
      provide: SUBJECT_DATA_ERASERS,
      useFactory: (account: AccountPiiAdapter, exportArtifacts: ExportArtifactEraser) => [
        account,
        exportArtifacts,
      ],
      inject: [AccountPiiAdapter, ExportArtifactEraser],
    },
  ],
  // ConsentService + the gate guard + crypto-shred port are reused by downstream features (021, 010, 026).
  exports: [ConsentService, ConsentGateGuard, CRYPTO_SHRED],
})
export class ConsentModule {}
