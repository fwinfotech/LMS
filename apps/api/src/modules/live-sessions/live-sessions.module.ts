import { Inject, Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { CoursesModule } from '../courses/courses.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { MinorGuardianModule } from '../minor-guardian/minor-guardian.module';
import { LiveSessionsService } from './application/live-sessions.service';
import { type ConferencingProviderPort, type RecordingConsentPort } from './domain/ports';
import { HostedConferencingAdapter } from './infrastructure/hosted-conferencing.adapter';
import { LiveSessionsPiiAdapter } from './infrastructure/live-sessions-pii.adapter';
import { PrismaLiveSessionRepository } from './infrastructure/prisma-live-session.repository';
import { RecordingConsentAdapter } from './infrastructure/recording-consent.adapter';
import {
  CONFERENCING_PROVIDER,
  LIVE_RECORDING_CONSENT,
  LIVE_SESSION_REPOSITORY,
} from './live-sessions.tokens';
import { LiveSessionsController } from './presentation/live-sessions.controller';
import { LiveSignalController } from './presentation/live-signal.controller';

/**
 * 043 — live-class-sessions module. The conferencing provider sits behind `CONFERENCING_PROVIDER` with
 * the default `HostedConferencingAdapter` stub (FR-003); the repository hides SQL/outbox behind
 * `LIVE_SESSION_REPOSITORY`; recording consent (009 + 036 minor fail-closed) behind
 * `LIVE_RECORDING_CONSENT`. The `live_classes` subject-data eraser is registered for 037 completeness
 * (registering both a provider + eraser so boot does not fail-closed). Boot also asserts the active
 * conferencing provider is registered (registry completeness, fail-closed).
 */
@Module({
  imports: [AuthModule, CoursesModule, EnrollmentsModule, ConsentModule, MinorGuardianModule],
  controllers: [LiveSessionsController, LiveSignalController],
  providers: [
    LiveSessionsService,
    LiveSessionsPiiAdapter,
    { provide: LIVE_SESSION_REPOSITORY, useClass: PrismaLiveSessionRepository },
    { provide: CONFERENCING_PROVIDER, useClass: HostedConferencingAdapter },
    { provide: LIVE_RECORDING_CONSENT, useClass: RecordingConsentAdapter },
  ],
  exports: [LiveSessionsService],
})
export class LiveSessionsModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly pii: LiveSessionsPiiAdapter,
    @Inject(CONFERENCING_PROVIDER) private readonly provider: ConferencingProviderPort,
    @Inject(LIVE_RECORDING_CONSENT) private readonly recordingConsent: RecordingConsentPort,
  ) {}

  onModuleInit(): void {
    // 037: register the live_classes provider + eraser so the DSR completeness gate is satisfied.
    this.registry.registerProvider(this.pii);
    this.registry.registerEraser(this.pii);
  }

  onApplicationBootstrap(): void {
    // Registry completeness (fail-closed): the conferencing provider and the recording-consent gate must
    // be bound, or scheduling/recording would silently no-op. A missing binding crashes boot loudly.
    if (typeof this.provider.createMeeting !== 'function' || this.provider.key.length === 0) {
      throw new Error('043 live-sessions: no conferencing provider bound to CONFERENCING_PROVIDER');
    }
    if (typeof this.recordingConsent.hasRecordingConsent !== 'function') {
      throw new Error('043 live-sessions: no recording-consent resolver bound');
    }
  }
}
