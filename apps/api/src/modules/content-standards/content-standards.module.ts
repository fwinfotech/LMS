import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { MediaModule } from '../media/media.module';
import { ProgressModule } from '../progress/progress.module';
import { ContentStandardsService } from './application/content-standards.service';
import { ImportProcessor, MANIFEST_SOURCE_PORT } from './application/import-processor';
import {
  BINDING_REPOSITORY,
  COMPLETION_WRITE_BACK_PORT,
  ENROLLMENT_CHECK_PORT,
  GRADE_WRITE_BACK_PORT,
  GRADEBOOK_ITEM_PORT,
  IMPORT_QUEUE_PORT,
  JWKS_VERIFIER_PORT,
  LAUNCH_REPOSITORY,
  LEARNING_RECORD_REPOSITORY,
  LESSON_BLOCK_PORT,
  LRS_CREDENTIAL_PORT,
  LTI_SIGNER_PORT,
  MANIFEST_PARSER_PORT,
  PACKAGE_REPOSITORY,
  PACKAGE_STORAGE_PORT,
  PLACEMENT_REPOSITORY,
  SCORE_REPOSITORY,
  SESSION_REPOSITORY,
  TOOL_REPOSITORY,
} from './content-standards.tokens';
import { ContentStandardsPiiAdapter } from './infrastructure/content-standards-pii.adapter';
import {
  InProcessImportQueueAdapter,
  NullManifestSourceAdapter,
} from './infrastructure/import-adapters';
import { JwksVerifierAdapter, LtiSignerAdapter } from './infrastructure/jose.adapter';
import { HmacLrsCredentialAdapter } from './infrastructure/lrs-credential.adapter';
import { ManifestParserAdapter } from './infrastructure/manifest-parser.adapter';
import {
  PrismaBindingRepository,
  PrismaLaunchRepository,
  PrismaLearningRecordRepository,
  PrismaPackageRepository,
  PrismaPlacementRepository,
  PrismaScoreRepository,
  PrismaSessionRepository,
  PrismaToolRepository,
} from './infrastructure/prisma-repositories';
import {
  CompletionWriteBackAdapter,
  EnrollmentCheckAdapter,
  GradebookItemAdapter,
  GradeWriteBackAdapter,
  LessonBlockAdapter,
  PackageStorageAdapter,
} from './infrastructure/write-back-adapters';
import { ContentStandardsAuthoringController } from './presentation/authoring.controller';
import { LtiXapiController } from './presentation/lti-xapi.controller';
import { ContentStandardsRuntimeController } from './presentation/runtime.controller';

/**
 * 052 Content Interoperability (SCORM / xAPI / LTI 1.3 consumer). Imports 008/013/015/016 for write-back
 * and authz; provides the use-case service, the eight Prisma repositories, and every port adapter. The
 * import job runs in-process via {@link ImportProcessor} (idempotent on packageId; swappable for a BullMQ
 * consumer). Producer of the `PackageImported` + `ScoreReturned` outbox events; `LessonCompleted` stays
 * owned by 016 (triggered via `CompletionWriteBackPort`, never re-emitted). Registers its `content_standards`
 * PII provider+eraser (037) at init.
 */
@Module({
  imports: [AuthModule, MediaModule, ProgressModule, EnrollmentsModule, ConsentModule],
  controllers: [
    ContentStandardsAuthoringController,
    ContentStandardsRuntimeController,
    LtiXapiController,
  ],
  providers: [
    ContentStandardsService,
    ImportProcessor,
    ContentStandardsPiiAdapter,
    // repositories
    { provide: PACKAGE_REPOSITORY, useClass: PrismaPackageRepository },
    { provide: SESSION_REPOSITORY, useClass: PrismaSessionRepository },
    { provide: LEARNING_RECORD_REPOSITORY, useClass: PrismaLearningRecordRepository },
    { provide: TOOL_REPOSITORY, useClass: PrismaToolRepository },
    { provide: PLACEMENT_REPOSITORY, useClass: PrismaPlacementRepository },
    { provide: LAUNCH_REPOSITORY, useClass: PrismaLaunchRepository },
    { provide: BINDING_REPOSITORY, useClass: PrismaBindingRepository },
    { provide: SCORE_REPOSITORY, useClass: PrismaScoreRepository },
    // ports
    { provide: PACKAGE_STORAGE_PORT, useClass: PackageStorageAdapter },
    { provide: MANIFEST_PARSER_PORT, useClass: ManifestParserAdapter },
    { provide: MANIFEST_SOURCE_PORT, useClass: NullManifestSourceAdapter },
    { provide: COMPLETION_WRITE_BACK_PORT, useClass: CompletionWriteBackAdapter },
    { provide: GRADE_WRITE_BACK_PORT, useClass: GradeWriteBackAdapter },
    { provide: GRADEBOOK_ITEM_PORT, useClass: GradebookItemAdapter },
    { provide: LTI_SIGNER_PORT, useClass: LtiSignerAdapter },
    { provide: JWKS_VERIFIER_PORT, useClass: JwksVerifierAdapter },
    { provide: ENROLLMENT_CHECK_PORT, useClass: EnrollmentCheckAdapter },
    { provide: LESSON_BLOCK_PORT, useClass: LessonBlockAdapter },
    { provide: IMPORT_QUEUE_PORT, useClass: InProcessImportQueueAdapter },
    { provide: LRS_CREDENTIAL_PORT, useClass: HmacLrsCredentialAdapter },
  ],
  exports: [ContentStandardsService, ImportProcessor],
})
export class ContentStandardsModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly pii: ContentStandardsPiiAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.pii);
    this.registry.registerEraser(this.pii);
  }
}
