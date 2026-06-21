import { Module, forwardRef } from '@nestjs/common';
import { AdminRetentionModule } from '../admin/admin-retention.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { MediaModule } from '../media/media.module.js';
import { RECORDING_RESOLVE_PORT } from '../media/recording-resolve.port.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { RecordingAccessController } from './recording-access.controller.js';
import { RecordingAccessService } from './recording-access.service.js';
import { RecordingAdminController } from './recording-admin.controller.js';
import { RecordingAdminService } from './recording-admin.service.js';
import { RecordingController } from './recording.controller.js';
import { RecordingIntegrityService } from './recording-integrity.service.js';
import { RecordingResolveAdapter } from './recording-resolve.adapter.js';
import { RecordingRetentionSweeper } from './recording-retention.sweeper.js';
import { RecordingService } from './recording.service.js';
import { RecordingStateReader } from './recording-state.reader.js';
import { RecordingPrivilegeRegistry } from './recording-privilege.registry.js';
import {
  CONSENT_GATE_PORT,
  AllowAfterNoticeConsentGateAdapter,
} from './consent-gate.port.js';
import {
  OBJECT_STORAGE_PORT,
  FilesystemObjectStorageAdapter,
} from './object-storage.port.js';
import {
  RECORDING_TEMPLATE_POLICY_PORT,
  DefaultRecordingTemplatePolicyAdapter,
} from './recording-template-policy.port.js';
import {
  REQUIRED_STEP_GATE_PORT,
  NoRequiredStepGateAdapter,
} from './required-step-gate.port.js';
import {
  RECORDING_NOTIFICATION_PORT,
  LoggingRecordingNotificationAdapter,
} from './recording-notification.port.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { RecordingNotificationAdapter } from '../notifications/adapters/recording-notification.adapter.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { TemplateBackedRecordingPolicyAdapter } from '../templates/template-backed-recording-policy.adapter.js';
import { TemplateRequiredStepGateAdapter } from '../templates/required-step-gate.adapter.js';
import { ConsentModule } from '../consent/consent.module.js';
import { RecordingConsentGateAdapter } from '../consent/recording-consent-gate.adapter.js';

/**
 * RecordingModule (feature 008), a 004 SIBLING module (NOT an extension of
 * MediaModule, the feature-006 ChatModule / feature-007 BreakoutModule pattern).
 * Imports MediaModule (via forwardRef — MediaModule's reconcile sweeper consumes
 * this module's RECORDING_RESOLVE_PORT, so the dependency is bidirectional) so it
 * injects the SAME MEDIA_SERVER_PORT (extended with the egress sub-capability — no
 * second SFU adapter) + SESSION_REALTIME_PORT (the push-only /session gateway, +1
 * recordingState push event — no second gateway). Reuses the AuditRecorder
 * (AuditModule), the public token-in-handler pattern (AuthModule/TokenService), and
 * the @OrgScoped/TenantPrismaService pattern (RbacModule) for the admin
 * recording-library/access-log read. The cross-feature seams (012 consent, 014
 * retention value/hold, 011 niche defaults) are bound to safe NON-WEAKENING default
 * adapters here; the object store is the filesystem-fallback encrypt-at-rest
 * default. The retention sweeper is gated by RECORDING_RETENTION_SWEEP_ENABLED
 * (tests invoke sweepDueRecordings() directly). Exports RECORDING_RESOLVE_PORT so
 * MediaModule's reconcile path resolves recordings server-authoritatively (T060).
 */
@Module({
  imports: [
    AuthModule,
    RbacModule,
    AuditModule,
    forwardRef(() => MediaModule),
    // Feature 011 owns templates — RecordingModule imports it to repoint the
    // RECORDING_TEMPLATE_POLICY_PORT + REQUIRED_STEP_GATE_PORT bindings to the
    // templates-owned adapters (the FILE_LINK_PORT precedent; the interfaces +
    // recording.service.ts are UNCHANGED). TemplatesModule imports only
    // Auth/Rbac/Audit, so this is acyclic.
    TemplatesModule,
    // Feature 012 owns consent — RecordingModule imports it to repoint the
    // CONSENT_GATE_PORT binding to the consent-owned RecordingConsentGateAdapter (the
    // FILE_LINK_PORT precedent; the interface + recording.service.ts are UNCHANGED).
    // ConsentModule imports no consumer, so this is acyclic.
    ConsentModule,
    // Feature 014 (T029) — RecordingModule imports AdminRetentionModule to repoint the
    // RECORDING_RETENTION_POLICY_PORT binding to the org-backed RecordingRetentionAdapter
    // (the useExisting/cross-module pattern; the interface + the sweeper are UNCHANGED).
    AdminRetentionModule,
    // Feature 016 (T047) — RecordingModule imports NotificationsModule to bind the NEW
    // RECORDING_NOTIFICATION_PORT to the real RecordingNotificationAdapter. The recording
    // lifecycle is UNCHANGED; only the new delivery seam is wired.
    NotificationsModule,
  ],
  controllers: [
    RecordingController,
    RecordingAccessController,
    RecordingAdminController,
  ],
  providers: [
    RecordingService,
    RecordingAccessService,
    RecordingIntegrityService,
    RecordingAdminService,
    RecordingRetentionSweeper,
    RecordingStateReader,
    RecordingResolveAdapter,
    // Feature 030 — RecordingModule provides + exports the privilege registry with a
    // SAFE-DEFAULT (no-exclusion) deriver; PrivilegeModule (which imports THIS) self-
    // registers the real deriver at onModuleInit. RecordingModule NEVER imports
    // PrivilegeModule (the 020 erasure-registry cycle break). The serve path consults the
    // registry interface, never the PrivilegeModule type.
    RecordingPrivilegeRegistry,
    { provide: RECORDING_RESOLVE_PORT, useClass: RecordingResolveAdapter },
    { provide: OBJECT_STORAGE_PORT, useClass: FilesystemObjectStorageAdapter },
    // Feature 012 (T049) — the 008 stub→real replacement: recording-start now reflects
    // REAL per-participant versioned consent (was always ALLOWED-after-notice). The
    // no-policy path stays ALLOWED (the safe default). AllowAfterNoticeConsentGateAdapter
    // is retained as the documented no-required-consent fallback.
    { provide: CONSENT_GATE_PORT, useExisting: RecordingConsentGateAdapter },
    AllowAfterNoticeConsentGateAdapter,
    // RECORDING_RETENTION_POLICY_PORT is now bound to the org-backed RecordingRetentionAdapter
    // exported by AdminRetentionModule (imported above) — feature 014's stub→real replacement.
    // Feature 011 (T043) — the 008 stub→real replacement: the recording template
    // policy now reflects the meeting's template snapshot (was the generic default).
    {
      provide: RECORDING_TEMPLATE_POLICY_PORT,
      useExisting: TemplateBackedRecordingPolicyAdapter,
    },
    // Feature 011 (T032/T043) — the recording-start CONSENT gate now reads the
    // meeting's required-step rows (was a no-op). The no-template path stays a no-op
    // because a no-template meeting has no MeetingRequiredStep rows.
    { provide: REQUIRED_STEP_GATE_PORT, useExisting: TemplateRequiredStepGateAdapter },
    // The safe defaults are retained as documented no-template fallbacks.
    DefaultRecordingTemplatePolicyAdapter,
    NoRequiredStepGateAdapter,
    // Feature 016 (T047) — RECORDING_NOTIFICATION_PORT bound to the real adapter (provided
    // by the imported NotificationsModule). LoggingRecordingNotificationAdapter stays as
    // the documented no-op default.
    LoggingRecordingNotificationAdapter,
    { provide: RECORDING_NOTIFICATION_PORT, useExisting: RecordingNotificationAdapter },
  ],
  exports: [
    RECORDING_RESOLVE_PORT,
    RecordingService,
    RecordingStateReader,
    // Feature 030 — exported so PrivilegeModule (which imports RecordingModule one-way)
    // injects the SAME registry singleton + RecordingService/RecordingAccessService.
    RecordingPrivilegeRegistry,
    RecordingAccessService,
  ],
})
export class RecordingModule {}
