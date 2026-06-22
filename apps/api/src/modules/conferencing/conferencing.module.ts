import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { AccountsModule } from './accounts/accounts.module';
import { AdminModule } from './admin/admin.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { AttendanceModule } from './attendance/attendance.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { AuthGuard } from './auth/guards/auth.guard';
import { BillingModule } from './billing/billing.module';
import { BookingModule } from './booking/booking.module';
import { BrandingModule } from './branding/branding.module';
import { BreachModule } from './breach/breach.module';
import { BreakoutModule } from './breakout/breakout.module';
import { ChatModule } from './chat/chat.module';
import { ClinicalModule } from './clinical/clinical.module';
import { ConsentModule } from './consent/consent.module';
import { CorrelationIdMiddleware } from './correlation-id.middleware';
import { CoursesModule } from './courses/courses.module';
import { CrisisModule } from './crisis/crisis.module';
import { DatabaseModule } from './database/database.module';
import { EmailModule } from './email/email.module';
import { ErasureModule } from './erasure/erasure.module';
import { FilesModule } from './files/files.module';
import { GuestsModule } from './guests/guests.module';
import { HealthModule } from './health/health.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { MachineAuthGuard } from './integrations/machine-auth.guard';
import { RateLimitGuard } from './integrations/rate-limit.guard';
import { InteropModule } from './interop/interop.module';
import { InvitationsModule } from './invitations/invitations.module';
import { LegalAgreementsModule } from './legal-agreements/legal-agreements.module';
import { LobbyModule } from './lobby/lobby.module';
import { MatterModule } from './matters/matters.module';
import { HostRoleRegistryModule } from './media/host-role-registry.module';
import { MediaModule } from './media/media.module';
import { MeetingsModule } from './meetings/meetings.module';
import { MembershipsModule } from './memberships/memberships.module';
import { MessagingModule } from './messaging/messaging.module';
import { MfaModule } from './mfa/mfa.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { PrivilegeModule } from './privilege/privilege.module';
import { PermissionsGuard } from './rbac/permissions.guard';
import { RbacModule } from './rbac/rbac.module';
import { RecordingModule } from './recording/recording.module';
import { RightsModule } from './rights/rights.module';
import { SsoModule } from './sso/sso.module';
import { TemplatesModule } from './templates/templates.module';
import { TranscriptionModule } from './transcription/transcription.module';
import { VerifiedIdentityModule } from './verified-identity/verified-identity.module';

/**
 * M4 consolidation — the VideoMeet (conferencing) aggregator module folded into the
 * single Lumen apps/api Nest process. It imports every VideoMeet feature module
 * (previously the standalone apps/conferencing-api AppModule) and registers the
 * VideoMeet authz guards as APP_GUARDs.
 *
 * Global stack reconciliation (M4):
 * - The success-response envelope, the global ValidationPipe, the global exception
 *   filter, idempotency/audit interceptors and the Lumen rate-limit guard are
 *   provided ONCE by Lumen's CommonModule + main.ts and apply process-wide. VideoMeet's
 *   own APP_PIPE / APP_FILTER are intentionally DROPPED here — conferencing routes use
 *   Lumen's identical global stack.
 * - VideoMeet's authz guards (MachineAuth → Auth → Permissions → RateLimit) carry
 *   product-specific authorization, so they are kept and registered as APP_GUARDs, but
 *   each one early-returns for non-conferencing requests (see isConferencingRoute) so it
 *   never runs against Lumen routes. The same applies to the correlation-id middleware,
 *   which is bound only to the `conferencing/*` route subtree.
 *
 * Guard order is significant (matches the original VideoMeet chain): machine-auth resolves
 * a synthetic actor first, then human-session auth, then default-deny permissions, then the
 * per-credential rate limiter.
 */
@Module({
  imports: [
    DatabaseModule,
    HostRoleRegistryModule,
    AuditModule,
    EmailModule,
    MessagingModule,
    RbacModule,
    AuthModule,
    MfaModule,
    AccountsModule,
    OrganizationsModule,
    MembershipsModule,
    InvitationsModule,
    GuestsModule,
    MeetingsModule,
    LobbyModule,
    MediaModule,
    ChatModule,
    BreakoutModule,
    RecordingModule,
    PrivilegeModule,
    FilesModule,
    TemplatesModule,
    ConsentModule,
    VerifiedIdentityModule,
    CrisisModule,
    TranscriptionModule,
    ClinicalModule,
    LegalAgreementsModule,
    ErasureModule,
    RightsModule,
    AttendanceModule,
    AdminModule,
    MatterModule,
    BillingModule,
    NotificationsModule,
    BrandingModule,
    AnalyticsModule,
    IntegrationsModule,
    BreachModule,
    SsoModule,
    BookingModule,
    CoursesModule,
    InteropModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: MachineAuthGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class ConferencingModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Scope VideoMeet's correlation-id middleware to conferencing routes only;
    // Lumen has its own correlation middleware for the rest of the surface.
    consumer.apply(CorrelationIdMiddleware).forRoutes('conferencing', 'conferencing/*path');
  }
}
