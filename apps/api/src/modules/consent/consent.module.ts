import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ERASED_SUBJECT_REFERENCE_PORT } from '../data-rights-completeness/data-rights-completeness.tokens';
import { PrismaErasedSubjectReferenceRepository } from '../data-rights-completeness/infrastructure/prisma-erased-subject-reference.repository';
import { PrismaLegalHoldRepository } from '../legal-hold/infrastructure/prisma-legal-hold.repository';
import { LEGAL_HOLD_PORT } from '../legal-hold/legal-hold.tokens';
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
import { CrossProductLinkEraser } from './infrastructure/cross-product-link-eraser';
import { CryptoShredService } from './infrastructure/crypto-shred.service';
import { ConsentLedgerEraser, ExportArtifactEraser } from './infrastructure/export-artifact.eraser';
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
    CrossProductLinkEraser,
    ConsentDataProvider,
    ExportArtifactEraser,
    ConsentLedgerEraser,
    { provide: CONSENT_LEDGER, useClass: PrismaConsentLedger },
    { provide: CONSENT_PURPOSE_REPOSITORY, useClass: PrismaConsentPurposeRepository },
    { provide: DATA_EXPORT_REPOSITORY, useClass: PrismaDataExportRepository },
    { provide: ERASURE_REPOSITORY, useClass: PrismaErasureRepository },
    { provide: CRYPTO_SHRED, useClass: CryptoShredService },
    // 037: the legal-hold + erased-subject-reference ports are bound here (the Prisma adapters depend
    // only on DB + jobs) so DataRightsService/ErasureExecutor can consume them without a module cycle.
    { provide: LEGAL_HOLD_PORT, useClass: PrismaLegalHoldRepository },
    { provide: ERASED_SUBJECT_REFERENCE_PORT, useClass: PrismaErasedSubjectReferenceRepository },
  ],
  // ConsentService + the gate guard + crypto-shred port + subject-data registry are reused by
  // downstream features (010 profiles register their PII provider/eraser; 021/026 use the gate).
  // 037: export the data-rights use cases + the two new ports + the registry/repos for the worker,
  // legal-hold, and completeness modules.
  exports: [
    ConsentService,
    ConsentGateGuard,
    CRYPTO_SHRED,
    SubjectDataRegistry,
    DataRightsService,
    ExportFulfiller,
    ErasureExecutor,
    DATA_EXPORT_REPOSITORY,
    ERASURE_REPOSITORY,
    LEGAL_HOLD_PORT,
    ERASED_SUBJECT_REFERENCE_PORT,
  ],
})
export class ConsentModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly accountPii: AccountPiiAdapter,
    private readonly consentData: ConsentDataProvider,
    private readonly exportArtifacts: ExportArtifactEraser,
    private readonly consentLedgerEraser: ConsentLedgerEraser,
    private readonly crossProductLinks: CrossProductLinkEraser,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.consentData);
    this.registry.registerProvider(this.accountPii);
    this.registry.registerEraser(this.accountPii);
    this.registry.registerEraser(this.exportArtifacts);
    // consent_ledger: provider above + this preserving (no-op) eraser satisfy the completeness gate (037).
    this.registry.registerEraser(this.consentLedgerEraser);
    // H3: on erasure, also pseudonymize the subject's LINKED conferencing/workspace accounts (else they
    // retain recoverable cleartext PII). storeKey user_profile → runs with the identity anchor.
    this.registry.registerEraser(this.crossProductLinks);
  }
}
