import { Module, type OnModuleInit } from '@nestjs/common';

import { AssessmentsModule } from '../assessments/assessments.module';
import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { MediaModule } from '../media/media.module';
import { SubmissionsModule } from '../submissions/submissions.module';
import { IntegrityService } from './application/integrity.service';
import { IntegrityGateAdapter } from './application/integrity-gate.adapter';
import { FakeOriginalityProvider, FakeProctoringProvider } from './infrastructure/fake-providers';
import { IntegrityPiiAdapter } from './infrastructure/integrity-pii.adapter';
import { PrismaIntegrityRepository } from './infrastructure/prisma-integrity.repository';
import { PrismaPeerCorpusLookup } from './infrastructure/prisma-peer-corpus.lookup';
import {
  INTEGRITY_GATE,
  INTEGRITY_REPOSITORY,
  ORIGINALITY_PROVIDER,
  PEER_CORPUS_LOOKUP,
  PROCTORING_PROVIDER,
} from './integrity.tokens';
import { IntegrityController } from './presentation/integrity.controller';
import { ProctoringCallbackController } from './presentation/proctoring-callback.controller';

/**
 * 045 academic-integrity module. Provides the integrity use cases, the fail-closed grading gate
 * (`IntegrityGateAdapter`, consumed by 019), and the swappable proctoring/originality provider ports
 * (default fakes; real vendor adapters deferred). Registers the integrity PII provider+eraser with the
 * 037 subject-data registry so proctoring artifacts + originality reports are exportable + erasable.
 */
@Module({
  imports: [AuthModule, AssessmentsModule, SubmissionsModule, ConsentModule, MediaModule],
  controllers: [IntegrityController, ProctoringCallbackController],
  providers: [
    IntegrityService,
    IntegrityGateAdapter,
    IntegrityPiiAdapter,
    { provide: INTEGRITY_REPOSITORY, useClass: PrismaIntegrityRepository },
    { provide: PEER_CORPUS_LOOKUP, useClass: PrismaPeerCorpusLookup },
    { provide: PROCTORING_PROVIDER, useClass: FakeProctoringProvider },
    { provide: ORIGINALITY_PROVIDER, useClass: FakeOriginalityProvider },
    { provide: INTEGRITY_GATE, useClass: IntegrityGateAdapter },
  ],
  exports: [IntegrityService, IntegrityGateAdapter, INTEGRITY_GATE],
})
export class IntegrityModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly integrityPii: IntegrityPiiAdapter,
  ) {}

  // 045→037: register the integrity PII provider/eraser so export + erasure cover proctoring + originality.
  onModuleInit(): void {
    this.registry.registerProvider(this.integrityPii);
    this.registry.registerEraser(this.integrityPii);
  }
}
