import { Module, forwardRef, type Provider } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { loadApiEnv } from '../config/env.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { RecordingModule } from '../recording/recording.module.js';
import { MediaController } from './media.controller.js';
import { MediaGateway } from './media.gateway.js';
import { MediaModeController } from './media-mode.controller.js';
import { MediaModeService } from './media-mode.service.js';
import { MediaService } from './media.service.js';
import { ScreenShareAdminController } from './screen-share-admin.controller.js';
import { ScreenShareController } from './screen-share.controller.js';
import { ScreenShareRequestService } from './screen-share-request.service.js';
import { ScreenShareService } from './screen-share.service.js';
import { ScreenShareSpotlightService } from './screen-share-spotlight.service.js';
// Feature 027 — in-meeting moderation controls (lands inside MediaModule; no new module).
import { ModerationController } from './moderation.controller.js';
import { ModerationService } from './moderation.service.js';
import { HandRaiseController } from './hand-raise.controller.js';
import { HandRaiseService } from './hand-raise.service.js';
import { AbuseReportController } from './abuse-report.controller.js';
import { AbuseReportAdminController } from './abuse-report-admin.controller.js';
import { AbuseReportService } from './abuse-report.service.js';
// Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions; lands inside MediaModule).
import { EngagementController } from './engagement.controller.js';
import { EngagementAdminController } from './engagement-admin.controller.js';
import { EngagementService } from './engagement.service.js';
import { EngagementAdminService } from './engagement-admin.service.js';
import { ReactionService } from './reaction.service.js';
import {
  MODERATION_MEDIA_PORT,
  MockModerationMediaAdapter,
} from './moderation-media.port.js';
import { SessionAdminController } from './session-admin.controller.js';
import { SessionAdminService } from './session-admin.service.js';
import { SessionReconcileSweeper } from './session-reconcile.sweeper.js';
import {
  JOIN_CONSENT_GATE_PORT,
  AllowAllJoinConsentGateAdapter,
} from './join-consent-gate.port.js';
import {
  JOIN_IDENTITY_GATE_PORT,
  AllowAllJoinIdentityGateAdapter,
} from './join-identity-gate.port.js';
import {
  CRISIS_READINESS_GATE_PORT,
  AllowAllCrisisReadinessGateAdapter,
} from './crisis-readiness-gate.port.js';
import { UnlimitedMediaCapacityAdapter } from './media-capacity.port.js';
import { BillingModule } from '../billing/billing.module.js';
import {
  MEDIA_SERVER_PORT,
  LocalLiveKitAdapter,
} from './media-server.port.js';
import { NoopSessionRealtimeAdapter } from './session-realtime.noop.js';
import { SESSION_REALTIME_PORT } from './session-realtime.port.js';
import { SHARE_RECORDING_PORT } from './share-recording.port.js';
import {
  LiveRecordingShareAdapter,
  RecordingStateReader,
} from '../recording/recording-state.reader.js';
import {
  TEMPLATE_SHARE_POLICY_PORT,
  HostOnlySharePolicyAdapter,
} from './template-share-policy.port.js';
import {
  TELEMETRY_PORT,
  LoggingTelemetryAdapter,
} from './telemetry.port.js';
import {
  PRESENCE_SEGMENT_PORT,
  NoopPresenceSegmentAdapter,
} from './presence-segment.port.js';
import { AttendanceModule } from '../attendance/attendance.module.js';
import { PresenceSegmentAdapter } from '../attendance/presence-segment.adapter.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { TemplateBackedSharePolicyAdapter } from '../templates/template-backed-share-policy.adapter.js';
import { ConsentModule } from '../consent/consent.module.js';
import { JoinConsentGateAdapter } from '../consent/join-consent-gate.adapter.js';
import { VerifiedIdentityModule } from '../verified-identity/verified-identity.module.js';
import { JoinIdentityGateAdapter } from '../verified-identity/join-identity-gate.adapter.js';
import { CrisisModule } from '../crisis/crisis.module.js';
import { CrisisReadinessGateAdapter } from '../crisis/crisis-readiness-gate.adapter.js';

/**
 * The realtime providers are env-gated (R8): when SESSION_REALTIME_ENABLED is
 * true the socket.io `/session` gateway is mounted and IS the SessionRealtimePort
 * adapter; when false (tests, REST-poll deployments) the gateway is NOT
 * registered — so no socket.io server attaches — and the port resolves to a
 * no-op. Tests further override SESSION_REALTIME_PORT with a recording adapter to
 * assert deltas. Keeping the gateway out of providers when disabled prevents a
 * dormant socket.io server per app (handle/timer accumulation across the suite).
 */
function realtimeProviders(): Provider[] {
  if (loadApiEnv().sessionRealtimeEnabled) {
    return [
      MediaGateway,
      { provide: SESSION_REALTIME_PORT, useExisting: MediaGateway },
    ];
  }
  return [{ provide: SESSION_REALTIME_PORT, useClass: NoopSessionRealtimeAdapter }];
}

/**
 * T028/T030/T075/T076 — MediaModule (feature 004). Mirrors the feature-003
 * LobbyModule shape: thin controllers; services own logic + audit; ports with
 * safe default adapters for every cross-feature seam (SFU 015/livekit,
 * capacity 015/002, telemetry 018, realtime gateway); a @nestjs/schedule reconcile
 * sweeper (Article X). RbacModule provides the request-scoped TenantPrismaService
 * (for the @OrgScoped staff read); AuthModule provides TokenService.
 *
 * The gateway IS the default SessionRealtimePort adapter (push-only). It
 * self-disables when SESSION_REALTIME_ENABLED=false (disconnects sockets); the
 * REST plane stays authoritative. Tests override SESSION_REALTIME_PORT with a
 * recording adapter so the suite never opens a socket (R8). The MediaServerPort
 * default adapter computes tokens locally and NEVER connects to a live SFU.
 */
@Module({
  // Feature 011 (T041) — TemplatesModule is imported to repoint the
  // TEMPLATE_SHARE_POLICY_PORT binding to the templates-owned
  // TemplateBackedSharePolicyAdapter (the FILE_LINK_PORT precedent; the interface +
  // screen-share.service.ts are UNCHANGED). TemplatesModule imports only
  // Auth/Rbac/Audit, so this is acyclic.
  imports: [
    RbacModule,
    AuthModule,
    forwardRef(() => RecordingModule),
    TemplatesModule,
    // Feature 012 (T024) — MediaModule imports ConsentModule to repoint the additive
    // JOIN_CONSENT_GATE_PORT binding to the consent-owned JoinConsentGateAdapter (the 008
    // REQUIRED_STEP_GATE_PORT additive precedent; the mintToken response shape is UNCHANGED).
    // ConsentModule imports no consumer, so this is acyclic.
    ConsentModule,
    // Feature 029 — MediaModule imports VerifiedIdentityModule to repoint the additive
    // JOIN_IDENTITY_GATE_PORT binding to the verified-identity-owned JoinIdentityGateAdapter
    // (the JOIN_CONSENT_GATE_PORT additive precedent; the mintToken response shape is UNCHANGED).
    // VerifiedIdentityModule imports only Auth/Rbac/Audit and reads via the raw PRISMA — never
    // MediaModule — so this is acyclic. AllowAllJoinIdentityGateAdapter stays the documented fallback.
    VerifiedIdentityModule,
    // Feature 031 — MediaModule imports CrisisModule to repoint the additive CRISIS_READINESS_GATE_PORT
    // binding to the crisis-owned CrisisReadinessGateAdapter (the JOIN_IDENTITY_GATE_PORT additive
    // precedent; the mintToken response shape is UNCHANGED). CrisisModule imports only Auth/Rbac/Audit
    // and reads via the raw PRISMA — never MediaModule — so this is acyclic. The port + the safe-default
    // AllowAllCrisisReadinessGateAdapter are OWNED BY MediaModule (so there is no cycle); CrisisModule
    // provides only the real adapter, which MediaModule rebinds via useExisting below.
    CrisisModule,
    // Feature 013 (T019) — MediaModule imports AttendanceModule (via forwardRef — the
    // RECORDING_RESOLVE_PORT precedent) to repoint the additive PRESENCE_SEGMENT_PORT
    // binding to the attendance-owned PresenceSegmentAdapter (the real append-only segment
    // capture). The adapter reads only the global PRISMA, so there is no hard cycle.
    forwardRef(() => AttendanceModule),
    // Feature 015 (T037) — MediaModule imports BillingModule to repoint the
    // MEDIA_CAPACITY_PORT binding to the billing-owned MediaCapacityAdapter (the
    // exporter-sub-module pattern; the MediaCapacityPort interface + the media join
    // enforcement are UNCHANGED). BillingModule imports only Rbac/Auth/Audit, so this is
    // acyclic. UnlimitedMediaCapacityAdapter stays as the documented no-plan fallback.
    BillingModule,
  ],
  controllers: [
    MediaController,
    MediaModeController,
    SessionAdminController,
    ScreenShareController,
    ScreenShareAdminController,
    // Feature 027 — moderation surfaces (@Public participant/host + @OrgScoped staff review).
    ModerationController,
    HandRaiseController,
    AbuseReportController,
    AbuseReportAdminController,
    // Feature 038 — engagement surfaces (@Public participant/host + @OrgScoped staff read).
    EngagementController,
    EngagementAdminController,
  ],
  providers: [
    MediaService,
    MediaModeService,
    SessionAdminService,
    SessionReconcileSweeper,
    ScreenShareService,
    ScreenShareRequestService,
    ScreenShareSpotlightService,
    // Feature 027 — moderation services + the mock media-effect port (no live SFU).
    ModerationService,
    HandRaiseService,
    AbuseReportService,
    // Feature 038 — engagement services (reuse ModerationService for principal + default-deny).
    EngagementService,
    EngagementAdminService,
    ReactionService,
    { provide: MODERATION_MEDIA_PORT, useClass: MockModerationMediaAdapter },
    { provide: MEDIA_SERVER_PORT, useClass: LocalLiveKitAdapter },
    // Feature 028 (T11) — the HOST-ROLE read-model seam (US4). HOST_ROLE_PORT is provided by
    // the @Global HostRoleRegistryModule (the singleton broker both planes inject without
    // importing each other — the IntegrationEventBus self-registration precedent). The
    // meetings-owned HostGrantService registers itself as the real delegate at onModuleInit;
    // until then the registry returns false (the media plane resolves roles standalone). No
    // local binding here — MediaModule MUST NOT import MeetingsModule.
    // Feature 015 (T037): MEDIA_CAPACITY_PORT is provided by the imported BillingModule
    // (bound to MediaCapacityAdapter) — no local binding. UnlimitedMediaCapacityAdapter
    // stays as the documented no-plan fallback the billing adapter delegates to.
    UnlimitedMediaCapacityAdapter,
    { provide: TELEMETRY_PORT, useClass: LoggingTelemetryAdapter },
    // Feature 012 (T024) — the additive JOIN consent seam, repointed to the consent-owned
    // JoinConsentGateAdapter (real per-participant versioned consent). The no-policy path
    // stays ALLOWED. AllowAllJoinConsentGateAdapter is retained as the documented fallback.
    { provide: JOIN_CONSENT_GATE_PORT, useExisting: JoinConsentGateAdapter },
    AllowAllJoinConsentGateAdapter,
    // Feature 029 — the additive NO-ADMIT-WITHOUT-VERIFIED-IDENTITY join seam, repointed to the
    // verified-identity-owned JoinIdentityGateAdapter (real per-subject identity verification;
    // the SAME hasVerified check the host required-step verdict reads). The no-IDENTITY_CHECK path
    // stays ALLOWED. AllowAllJoinIdentityGateAdapter is retained as the documented fallback.
    { provide: JOIN_IDENTITY_GATE_PORT, useExisting: JoinIdentityGateAdapter },
    AllowAllJoinIdentityGateAdapter,
    // Feature 031 — the additive CRISIS-READINESS join seam, repointed to the crisis-owned
    // CrisisReadinessGateAdapter (real per-meeting LOCATION + EMERGENCY_CONTACT readiness; the SAME
    // MeetingRequiredStep state the host checklist reads). The no-crisis-step path stays ALLOWED and
    // the HOST token is never gated. AllowAllCrisisReadinessGateAdapter is retained as the documented
    // fallback (owned here so there is no MediaModule↔CrisisModule cycle).
    { provide: CRISIS_READINESS_GATE_PORT, useExisting: CrisisReadinessGateAdapter },
    AllowAllCrisisReadinessGateAdapter,
    // Feature 011 (T041) — the 005 stub→real replacement: the share default now
    // reflects the meeting's template snapshot (was always HOST_ONLY). The
    // no-template path stays HOST_ONLY (the adapter's safe default when the snapshot
    // has no share slice). HostOnlySharePolicyAdapter is retained as the documented
    // safe default.
    { provide: TEMPLATE_SHARE_POLICY_PORT, useExisting: TemplateBackedSharePolicyAdapter },
    HostOnlySharePolicyAdapter,
    // Feature 008 (T062) — the 004→008 stub→real replacement: the share-recording
    // read now observes the REAL live recordingActive (the consent half stays 012's).
    // RecordingStateReader needs only the global PRISMA, so no RecordingModule
    // import is required (avoids a MediaModule↔RecordingModule cycle).
    RecordingStateReader,
    { provide: SHARE_RECORDING_PORT, useClass: LiveRecordingShareAdapter },
    // Feature 013 (T019) — the presence-segment capture seam, repointed to the real
    // attendance-owned PresenceSegmentAdapter (useExisting via the AttendanceModule
    // forwardRef import). The 004 presence transitions now fill the append-only segment
    // ledger. NoopPresenceSegmentAdapter is retained as the documented fallback.
    { provide: PRESENCE_SEGMENT_PORT, useExisting: PresenceSegmentAdapter },
    NoopPresenceSegmentAdapter,
    ...realtimeProviders(),
  ],
  // Export the shared realtime port so the feature-006 ChatModule publishes chat
  // deltas through the SAME `/session` gateway (the plan's "reuses 004's gateway"
  // decision — no second gateway). The binding is no-op-safe when realtime is off.
  // Export MEDIA_SERVER_PORT so the feature-007 BreakoutModule injects the SAME
  // LocalLiveKitAdapter instance to mint the per-breakout, room-scoped credential
  // through the existing seam (mintToken({ roomName: <breakout room name>, … }),
  // the same role→grant mapping) — the plan's "MediaModule must add
  // MEDIA_SERVER_PORT to its exports" decision (no second SFU adapter).
  exports: [SESSION_REALTIME_PORT, MEDIA_SERVER_PORT],
})
export class MediaModule {}
