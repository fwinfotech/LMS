import {
  Module,
  ValidationPipe,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule } from 'nestjs-pino';
import { correlationId } from '@repo/shared';
import { AccountsModule } from './accounts/accounts.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { AttendanceModule } from './attendance/attendance.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AuthGuard } from './auth/guards/auth.guard.js';
import { BillingModule } from './billing/billing.module.js';
import { BookingModule } from './booking/booking.module.js';
import { BrandingModule } from './branding/branding.module.js';
import { BreachModule } from './breach/breach.module.js';
import { BreakoutModule } from './breakout/breakout.module.js';
import { ChatModule } from './chat/chat.module.js';
import { AppExceptionFilter } from './common/http-exception.filter.js';
import {
  CORRELATION_ID_HEADER,
  CorrelationIdMiddleware,
} from './correlation-id.middleware.js';
import { ConsentModule } from './consent/consent.module.js';
import { DatabaseModule } from './database/database.module.js';
import { EmailModule } from './email/email.module.js';
import { ErasureModule } from './erasure/erasure.module.js';
import { FilesModule } from './files/files.module.js';
import { MessagingModule } from './messaging/messaging.module.js';
import { GuestsModule } from './guests/guests.module.js';
import { HealthModule } from './health/health.module.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import { MachineAuthGuard } from './integrations/machine-auth.guard.js';
import { RateLimitGuard } from './integrations/rate-limit.guard.js';
import { InvitationsModule } from './invitations/invitations.module.js';
import { LegalAgreementsModule } from './legal-agreements/legal-agreements.module.js';
import { LobbyModule } from './lobby/lobby.module.js';
import { MediaModule } from './media/media.module.js';
import { HostRoleRegistryModule } from './media/host-role-registry.module.js';
import { MeetingsModule } from './meetings/meetings.module.js';
import { MembershipsModule } from './memberships/memberships.module.js';
import { MfaModule } from './mfa/mfa.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { PermissionsGuard } from './rbac/permissions.guard.js';
import { RbacModule } from './rbac/rbac.module.js';
import { RecordingModule } from './recording/recording.module.js';
import { PrivilegeModule } from './privilege/privilege.module.js';
import { RightsModule } from './rights/rights.module.js';
import { SsoModule } from './sso/sso.module.js';
import { TemplatesModule } from './templates/templates.module.js';
import { VerifiedIdentityModule } from './verified-identity/verified-identity.module.js';
import { CrisisModule } from './crisis/crisis.module.js';
import { TranscriptionModule } from './transcription/transcription.module.js';
import { ClinicalModule } from './clinical/clinical.module.js';
import { MatterModule } from './matters/matters.module.js';
import { CoursesModule } from './courses/courses.module.js';
import { InteropModule } from './interop/interop.module.js';

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env['LOG_LEVEL'] ?? 'info',
        // The correlation id doubles as the pino request id so it appears in
        // every log line for the request (`req.id` + `correlationId` prop).
        genReqId: (req, res) => {
          const header = req.headers[CORRELATION_ID_HEADER];
          const id =
            typeof header === 'string' && header.length > 0
              ? header
              : correlationId();
          res.setHeader(CORRELATION_ID_HEADER, id);
          return id;
        },
        customProps: (req) => ({
          correlationId: (req as { id?: string | number }).id ?? '',
        }),
        // Structured JSON logs with PII/secret redaction (Article XIII,
        // FR-043): passwords, tokens, secrets, recovery codes never reach
        // logs. Wildcards cover nested objects one level deep.
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'res.headers["set-cookie"]',
            '*.password',
            '*.newPassword',
            '*.currentPassword',
            '*.email',
            '*.token',
            '*.refreshToken',
            '*.accessToken',
            '*.mfaToken',
            '*.joinToken',
            '*.guestToken',
            '*.hostToken',
            '*.mediaToken',
            '*.sessionToken',
            '*.livekitApiSecret',
            '*.url',
            '*.secret',
            '*.otpauthUri',
            '*.recoveryCode',
            '*.recoveryCodes',
            '*.passwordHash',
            '*.mfaSecretEnc',
            '*.tokenHash',
            '*.refreshTokenHash',
            '*.codeHash',
            // Feature 019 — integration credential / webhook signing secrets
            // (never logged, Article XIII / FR-008 / FR-027).
            '*.secretHash',
            '*.signingSecret',
            '*.signingSecretEnc',
            '*.clientSecret',
            'req.body.password',
            'req.body.newPassword',
            'req.body.currentPassword',
            'req.body.email',
            'req.body.token',
            'req.body.refreshToken',
            'req.body.mfaToken',
            'req.body.code',
            'req.body.recoveryCode',
            'req.body.joinToken',
            'req.body.guestToken',
          ],
        },
      },
    }),
    // Mount the @Cron scheduler everywhere EXCEPT tests. Under `pnpm -r test`
    // every suite shares one sequential dev DB and tears its app/pg-pool down in
    // afterAll; an EVERY_MINUTE sweeper tick (lobby-idle, reminder, session-
    // reconcile, chat-retention, …) firing mid-teardown rejects its in-flight
    // transaction as an unhandled rejection and crashes the vitest worker
    // ("Worker exited unexpectedly"), making the gate flaky. Every sweeper is
    // covered by DIRECT invocation in its spec (Article X — server-authoritative,
    // not timing-dependent), so disabling the cron in tests changes no coverage.
    ...(process.env['NODE_ENV'] === 'test' ? [] : [ScheduleModule.forRoot()]),
    DatabaseModule,
    // Feature 028 — the @Global host-role broker (the singleton HostRoleRegistry bound as
    // HOST_ROLE_PORT). MediaService consumes it for grant-driven HOST resolution; the
    // meetings-owned HostGrantService self-registers as the real delegate at onModuleInit,
    // breaking the meetings↔media cycle (the IntegrationEventBus precedent).
    HostRoleRegistryModule,
    AuditModule,
    EmailModule,
    // Feature 025 — multichannel notifications. The @Global leaf MessagingModule binds
    // MESSAGING_PORT (no-live-send dev outbox / provider stub) for the SMS/WhatsApp delivery
    // legs. Registered for clarity (it is @Global); NotificationsModule imports it too.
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
    // Feature 030 — tele-law privilege & evidence. A RecordingModule SIBLING that imports
    // RecordingModule ONE-WAY (reusing resolvePrincipal/requireLiveSession + the serve path)
    // and self-registers the real privilege-manifest deriver into RecordingModule's
    // RecordingPrivilegeRegistry at onModuleInit (the 020 erasure-registry cycle break —
    // RecordingModule never imports PrivilegeModule). Registered after RecordingModule so the
    // registry it depends on is in the graph.
    PrivilegeModule,
    FilesModule,
    // Feature 011 — register TemplatesModule directly (not only transitively via
    // RecordingModule) so its APP_INTERCEPTOR (the post-create template.selected +
    // required-step hook) is reliably mounted and the module graph is explicit.
    TemplatesModule,
    // Feature 012 — consent, notices & acknowledgments. Owns consent; supplies the real
    // verdicts behind the four gate seams (008/010/011 + the additive 004 join seam).
    ConsentModule,
    // Feature 029 — verified party/witness identity. A TemplatesModule/MediaModule SIBLING
    // (imports only Auth/Rbac/Audit) that owns the IdentityVerification ledger + the two real
    // gate adapters; Templates/Media import IT and rebind their IDENTITY_VERDICT_PORT /
    // JOIN_IDENTITY_GATE_PORT via useExisting. Registered explicitly for module-graph clarity.
    VerifiedIdentityModule,
    // Feature 031 — tele-therapy crisis safety. A MediaModule/ConsentModule SIBLING (imports only
    // Auth/Rbac/Audit) owning the PatientSafetyContext capture + the append-only CrisisEvent
    // evidence + the admin safety register; MediaModule imports IT and rebinds its
    // CRISIS_READINESS_GATE_PORT via useExisting. Registered explicitly for module-graph clarity.
    CrisisModule,
    // Feature 033 — AI consent & transcription. An 008/012 SIBLING (a NEW module) owning the
    // AI-transcription control plane: the AI-PROCESSING consent gate (AI-opt-in default-deny — a
    // DISTINCT policy key from recording's), the encrypt-at-rest transcript + summary (the 008
    // OBJECT_STORAGE_PORT, a DISTINCT key namespace), and the idempotent retention sweep. Imports
    // ConsentModule ONE-WAY for the real AI_CONSENT_GATE_PORT (bound there at the single
    // gate-binding site); ConsentModule imports no consumer, so no cycle. Live ASR/LLM are flagged
    // follow-ups behind the mock ports.
    TranscriptionModule,
    // Feature 035 — tele-therapy clinical documentation. A 031/033 SIBLING (a NEW module)
    // owning the practitioner-authored clinical-record control plane: server-scored SCREENING
    // instruments (PHQ-9/GAD-7, the frozen shared catalog), append-only versioned SOAP /
    // treatment-plan amendments, frozen-catalog ICD-10 coding, default-deny AUDITED body access
    // (author OR consent:manage), encrypt-at-rest bodies (the 008 OBJECT_STORAGE_PORT, a DISTINCT
    // clinical/<org>/<recordId>/v<seq> key namespace), and an idempotent legal-hold-aware
    // retention sweep. Imports ONLY Auth/Rbac/Audit — acyclic; NO @Public participant plane
    // (every surface is @OrgScoped). Reuses consent:read/consent:manage (NO new RBAC permission).
    ClinicalModule,
    // Feature 026 — versioned legal agreements + Trust Center. A ConsentModule SIBLING
    // (no import — cycle-free) owning org-level versioned legal agreements (TOS/Privacy/DPA),
    // the append-only version-pinned org acceptance trail (the procurement gate), and the
    // @Public Trust-Center content surface. DISTINCT from feature-001 TermsAcceptance + 012
    // per-meeting consent. Imports only Auth/Rbac/Audit.
    LegalAgreementsModule,
    // Feature 020 — subject-data erasure engine (DPDP s.12 executor). @Global; rebinds
    // RETENTION_ERASURE_PORT to the real orchestrator so 012's erasure request executes.
    ErasureModule,
    // Feature 021 — data-principal rights portal (DPDP s.13/s.14). A ConsentModule SIBLING
    // (no import — cycle risk) owning the RECEIVED → IDENTITY_VERIFIED → FULFILLED|REJECTED
    // lifecycle + the append-only transition ledger; an ERASURE fulfilment drives the 020
    // orchestrator (injected directly from the @Global ErasureModule). Registered after
    // ErasureModule so the orchestrator binding it depends on is in the graph.
    RightsModule,
    // Feature 013 — attendance & participation tracking. Owns attendance/certificates;
    // fills the 004 presence-segment seam + the 011 attendance/certificate verdict seam.
    AttendanceModule,
    // Feature 014 — admin console. Owns org meeting defaults + per-data-class retention
    // value + legal-hold state + support diagnostics + the dashboard/health/compliance
    // checklist; fills the five retention seams (006/008/010/013/009) with org-backed
    // adapters + the org-default precedence bottom layer (011's resolver base).
    AdminModule,
    // Feature 036 — tele-law matter / case management. A PrivilegeModule/RecordingModule
    // SIBLING owning the org-scoped Matter aggregate + polymorphic links + the gap-free
    // APPEND-ONLY exhibit lifecycle + the §65B APPEND-ONLY recording certification + the
    // matter-scoped bulk legal-hold. Imports AdminModule ONE-WAY to REUSE the 014
    // LegalHoldsService (acyclic — AdminModule never imports MatterModule); reads linked
    // recordings/files/sessions READ-ONLY via TenantPrismaService (never via those modules'
    // behavior, so no cycle). Registered after AdminModule so the legal-hold seam it imports
    // is in the graph.
    MatterModule,
    // Feature 015 — billing & subscriptions. Owns the commercial state (plans, the
    // per-org subscription + status/period/trial, seats + grants, add-ons, invoices,
    // entitlement resolution, server-authoritative trial/period transitions, validated +
    // idempotent webhooks); fills the four plan-limit seams (002/003/004/010) + the 014
    // billing-settings console seam.
    BillingModule,
    // Feature 016 — notifications & reminders. Owns notification DELIVERY: rebinds the
    // 002/003/015 delivery-port stubs + adds the 008/013 delivery seams to the real
    // exactly-once EmailNotificationAdapter (NO-LIVE-SEND); template/lead-time admin +
    // delivery-log read + provider webhook. Registered directly so its controllers +
    // (eventually) any global providers mount; the seam-owning modules import it to rebind.
    NotificationsModule,
    // Feature 017 — branding & white-labeling. Owns the org branding record + the
    // admin/public branding API surface; the 013/016 seams are rebound at their owning
    // modules' declaration sites (BrandingSeamModule) so each consumer resolves the org
    // adapter. Registered after Notifications/Attendance (whose seams it fills).
    BrandingModule,
    // Feature 018 — analytics & reporting. Owns the derived read-models (AnalyticsDailyFact) + the
    // server-authoritative idempotent refresh sweeper + the role-/tenant-scoped read & audited
    // export surfaces. A pure read-only consumer of every lower-numbered source signal; reshapes
    // no seam. Registered last (it consumes the others' signals, owns nothing they depend on).
    AnalyticsModule,
    // Feature 019 — integrations (calendar sync, webhooks, public API). Owns the
    // public-API machine-auth path + the webhook pipeline + the machine-credential
    // lifecycle; FILLS the 002 CalendarSyncPort seam (the real MockCalendarSyncAdapter,
    // interface unchanged) and CONSUMES the owning features' lifecycle events via the
    // IntegrationEventBus. Registered last among the feature modules (it consumes 002's
    // calendar seam; MeetingsModule imports IntegrationsModule to rebind it).
    IntegrationsModule,
    // Feature 022 — personal-data breach notification (DPDP s.8(6)). A sibling org-admin
    // module that OWNS the breach lifecycle + the append-only evidence ledger and consumes
    // the frozen 016 delivery/recipient seams + the 009 AuditRecorder unchanged. Registered
    // after IntegrationsModule (it depends on NotificationsModule's exported delivery seam).
    BreachModule,
    // Feature 032 — enterprise SSO (SAML/OIDC) + SCIM 2.0 provisioning. An IntegrationsModule
    // sibling that adds an external-identity boundary resolving INTO the existing six-role
    // matrix (the 019 machine-auth discipline). Imports Auth (the /auth/signin contract) /
    // Rbac / Audit / Organizations (DomainRestrictionService) / Database; binds the
    // IdentityProviderPort to the deterministic MockSamlOidcAdapter (no live xml-dsig/JWKS).
    SsoModule,
    // Feature 034 — public booking + client payment COLLECTION. A 015 BillingModule SIBLING
    // (one-way booking → { rbac, auth, audit, meetings, billing }) owning the bookable-page +
    // availability + exactly-once reservation + FIFO waitlist + no-show/late-cancel fee policy
    // + the SEPARATE client→practitioner payment ledger & webhook pipeline. The @Public
    // booking surface resolves the org FROM the path slug; the admin plane is @OrgScoped +
    // booking:read/manage (Host own-scope). Registered after BillingModule (whose
    // PaymentProcessorPort it re-provides locally) and MeetingsModule (whose JoinLinksService
    // it reuses to mint meetings in-tx from the singleton paths).
    BookingModule,
    // Feature 037 — EDUCATION courses, cohorts & enrollment. A 034 BookingModule / 013
    // AttendanceModule SIBLING (one-way courses → { rbac, auth, audit, meetings, attendance })
    // owning the Course curriculum shell + the Cohort run + its CohortSession links + the
    // capacity-bounded idempotent Enrollment roster (+ FIFO waitlist) + the APPEND-ONLY
    // attendance-DERIVED CohortCompletion + completion-certificate issuance. A cohort session is
    // a 002 meeting minted via the EXPORTED singleton JoinLinksService (the booking minter
    // precedent); a completion certificate EXTENDS the 013 Certificate via the EXPORTED
    // CertificateService (NO new certificate table); NO-CERTIFICATE-BEFORE-COMPLETION. The admin
    // plane is @OrgScoped + course:read/manage (Host own-scope via Cohort.instructorAccountId).
    // Registered after AttendanceModule + MeetingsModule (whose exports it reuses).
    CoursesModule,
    // Feature 039 — vertical interop exports + data import. A 035/036/037 SIBLING (the
    // IntegrationsModule mock-adapter precedent — all external effects behind ports with
    // deterministic, network-free mock adapters). Owns the export control plane (FHIR / DMS / LMS
    // behind three EXPORT ports, PII-minimized + encrypted-at-rest artifacts) + the CSV import
    // control plane (dry-run → idempotent apply via the EXISTING InvitationsService / GuestsService /
    // CoursesAdminService flows, never a raw insert). One-way: interop → { invitations, guests,
    // courses, clinical/files/matters source models via raw PRISMA }; nothing imports it.
    // Registered after CoursesModule (whose CoursesAdminService it reuses for STUDENT_ROSTER).
    InteropModule,
    HealthModule,
  ],
  providers: [
    // Guard order is significant (research R8): the machine-auth path (feature 019)
    // resolves a synthetic actor FIRST so the AuthGuard short-circuits for public-API
    // calls; then authentication (human session), then the default-deny permission
    // layer, then the per-credential rate limiter (after auth — it keys on the
    // resolved credential; human sessions pass through untouched).
    { provide: APP_GUARD, useClass: MachineAuthGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    },
    { provide: APP_FILTER, useClass: AppExceptionFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
