import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule } from 'nestjs-pino';

import { CommonModule } from './common/common.module';
import { AppConfigService } from './config/app-config.service';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AssessmentsModule } from './modules/assessments/assessments.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { CalendarModule } from './modules/calendar/calendar.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CertificatesModule } from './modules/certificates/certificates.module';
import { ConferencingModule } from './modules/conferencing/conferencing.module';
import { ConsentModule } from './modules/consent/consent.module';
import { ContentStandardsModule } from './modules/content-standards/content-standards.module';
import { CouponsSeatsModule } from './modules/coupons-seats/coupons-seats.module';
import { CoursesModule } from './modules/courses/courses.module';
import { DataRightsCompletenessModule } from './modules/data-rights-completeness/data-rights-completeness.module';
import { DiscussionsModule } from './modules/discussions/discussions.module';
import { EnrollmentsModule } from './modules/enrollments/enrollments.module';
import { EntitlementModule } from './modules/entitlement/entitlement.module';
import { FederationModule } from './modules/federation/federation.module';
import { GamificationModule } from './modules/gamification/gamification.module';
import { GradebookModule } from './modules/gradebook/gradebook.module';
import { GradingModule } from './modules/grading/grading.module';
import { GstModule } from './modules/gst/gst.module';
import { HealthModule } from './modules/health/health.module';
import { I18nModule } from './modules/i18n/i18n.module';
import { IdentityModule } from './modules/identity/identity.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { IntegrityModule } from './modules/integrity/integrity.module';
import { LegalHoldModule } from './modules/legal-hold/legal-hold.module';
import { LessonsModule } from './modules/lessons/lessons.module';
import { LiveSessionsModule } from './modules/live-sessions/live-sessions.module';
import { MediaModule } from './modules/media/media.module';
import { MinorGuardianModule } from './modules/minor-guardian/minor-guardian.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OfflineModule } from './modules/offline/offline.module';
import { OperatorRecoveryModule } from './modules/operator-recovery/operator-recovery.module';
import { ProgramsModule } from './modules/programs/programs.module';
import { ProgressModule } from './modules/progress/progress.module';
import { QuestionBankModule } from './modules/question-bank/question-bank.module';
import { RetentionModule } from './modules/retention/retention.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { RubricsModule } from './modules/rubrics/rubrics.module';
import { SubmissionsModule } from './modules/submissions/submissions.module';
import { SupportModule } from './modules/support/support.module';
import { TenancyModule } from './modules/tenants/tenancy.module';
import { UsersModule } from './modules/users/users.module';
import { WorkspaceModule } from './modules/workspace/workspace.module';
import { buildPinoOptions } from './observability/logger.config';

@Module({
  imports: [
    CommonModule,
    ScheduleModule.forRoot(), // 039: drives the subscription-expiry sweep (@Interval)
    LoggerModule.forRootAsync({
      imports: [CommonModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => buildPinoOptions(config.logLevel, config.logPretty),
    }),
    HealthModule,
    I18nModule,
    TenancyModule,
    AuthModule,
    IdentityModule,
    ConsentModule,
    LegalHoldModule,
    DataRightsCompletenessModule,
    UsersModule,
    MinorGuardianModule,
    CoursesModule,
    LessonsModule,
    MediaModule,
    CatalogModule,
    EntitlementModule,
    EnrollmentsModule,
    ProgressModule,
    OfflineModule,
    AssessmentsModule,
    SubmissionsModule,
    RubricsModule,
    QuestionBankModule,
    IntegrityModule,
    GradingModule,
    CertificatesModule,
    NotificationsModule,
    DiscussionsModule,
    CalendarModule,
    LiveSessionsModule,
    GamificationModule,
    AuditModule,
    RetentionModule,
    AnalyticsModule,
    GradebookModule,
    IntegrationsModule,
    BillingModule,
    GstModule,
    ReviewsModule,
    FederationModule,
    CouponsSeatsModule,
    ProgramsModule,
    ContentStandardsModule,
    OperatorRecoveryModule,
    SupportModule,
    // M4 consolidation — VideoMeet (conferencing) folded into this single Nest process.
    // All conferencing controllers are namespaced under `conferencing/`; VideoMeet's authz
    // guards run only for those routes (see ConferencingModule).
    ConferencingModule,
    // Task 6 / M9 consolidation — NovaFlow workspace domain ported to NestJS (proof slice: conflicts).
    // Controllers keep their literal /v1/* paths (VERSION_NEUTRAL); the workspace principal guard +
    // exception filter are scoped to these controllers only, on the M8 search_path pool.
    WorkspaceModule,
  ],
})
export class AppModule {}
