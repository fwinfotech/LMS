import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AdminDefaultsModule } from '../admin/admin-defaults.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { MEETING_TEMPLATE_PORT } from '../meetings/meeting-template.port.js';
import { TEMPLATE_SHARE_POLICY_PORT } from '../media/template-share-policy.port.js';
import { TEMPLATE_CHAT_POLICY_PORT } from '../chat/template-chat-policy.port.js';
import { RECORDING_TEMPLATE_POLICY_PORT } from '../recording/recording-template-policy.port.js';
import {
  AllowAfterNoticeTemplateConsentGateAdapter,
  TEMPLATE_CONSENT_GATE_PORT,
} from './consent-gate.port.js';
import {
  ATTENDANCE_VERDICT_PORT,
  RecordedAttendanceVerdictAdapter,
} from './attendance-verdict.port.js';
import {
  IDENTITY_VERDICT_PORT,
  RecordedIdentityVerdictAdapter,
} from './identity-verdict.port.js';
import { AttendanceModule } from '../attendance/attendance.module.js';
import { AttendanceVerdictAdapter } from '../attendance/attendance-verdict.adapter.js';
import { VerifiedIdentityModule } from '../verified-identity/verified-identity.module.js';
import { IdentityVerdictAdapter } from '../verified-identity/identity-verdict.adapter.js';
import { ConsentModule } from '../consent/consent.module.js';
import { TemplateConsentGateAdapter } from '../consent/template-consent-gate.adapter.js';
import { MeetingSelectionRegistry } from './meeting-selection.registry.js';
import { MeetingTemplateResolver } from './meeting-template.resolver.js';
import { TemplateRequiredStepGateAdapter } from './required-step-gate.adapter.js';
import { RequiredStepsController } from './required-steps.controller.js';
import { RequiredStepsService } from './required-steps.service.js';
import { TemplateBackedChatPolicyAdapter } from './template-backed-chat-policy.adapter.js';
import { TemplateBackedRecordingPolicyAdapter } from './template-backed-recording-policy.adapter.js';
import { TemplateBackedSharePolicyAdapter } from './template-backed-share-policy.adapter.js';
import { TemplateSelectionInterceptor } from './template-selection.interceptor.js';
import { TemplatesAdminController } from './templates-admin.controller.js';
import { TemplatesAdminService } from './templates-admin.service.js';
import { TemplatesSeedService } from './templates.seed.js';
import { TemplatesSelectionService } from './templates-selection.service.js';

/**
 * TemplatesModule (feature 011), a 008/010 SIBLING module (NOT an extension of
 * MeetingsModule/ChatModule). Reuses — does not redefine — the AuditRecorder
 * (AuditModule, the live 009 hash-chained store), the public token-in-handler
 * pattern (AuthModule/TokenService) for the session required-step surface, and the
 * @OrgScoped/TenantPrismaService + @RequirePermission pattern (RbacModule) for the
 * admin catalog/clone/edit/read.
 *
 * EXPORTS the four REAL template-policy adapters (002 resolver, 005 share, 006 chat,
 * 008 recording) + the required-step gate adapter so the four consuming modules each
 * import TemplatesModule and repoint their port `useClass` from the safe-default
 * adapter to the templates-owned one — the FILE_LINK_PORT precedent (the interfaces +
 * the consumers' service code are UNCHANGED, Article XI). The three meeting-keyed
 * adapters + the resolver + the gate read via the raw global PrismaClient, so this
 * module imports NONE of the four consumers — no cycle.
 *
 * The TemplateSelectionInterceptor (APP_INTERCEPTOR) is the post-create hook that
 * writes the required-step rows + emits template.selected AFTER a from-template
 * meeting create commits — keeping meetings.service.ts unchanged.
 */
@Module({
  // Feature 012 (T051) — TemplatesModule imports ConsentModule to repoint the
  // TEMPLATE_CONSENT_GATE_PORT binding to the consent-owned TemplateConsentGateAdapter
  // (the consuming-imports-owner direction; ConsentModule does NOT import TemplatesModule —
  // the adapter reads via the raw client, no cycle). required-steps.service.ts is UNCHANGED.
  // Feature 013 (T054) — TemplatesModule imports AttendanceModule to repoint the
  // ATTENDANCE_VERDICT_PORT binding to the attendance-owned AttendanceVerdictAdapter (the
  // same consuming-imports-owner direction; AttendanceModule does NOT import TemplatesModule —
  // the adapter reads via the raw PRISMA, no cycle). required-steps.service.ts is UNCHANGED.
  // Feature 014 (T020) — TemplatesModule imports AdminDefaultsModule to repoint the
  // MeetingTemplateResolver's base to ORG_DEFAULTS_PORT (the org-default precedence
  // bottom layer; the MeetingTemplatePort interface is UNCHANGED). AdminDefaultsModule
  // imports only Rbac/Audit (never TemplatesModule), so this is acyclic.
  imports: [
    AuthModule,
    RbacModule,
    AuditModule,
    ConsentModule,
    AttendanceModule,
    AdminDefaultsModule,
    // Feature 029 — TemplatesModule imports VerifiedIdentityModule to repoint the
    // IDENTITY_VERDICT_PORT binding to the verified-identity-owned IdentityVerdictAdapter (the
    // same consuming-imports-owner direction as ConsentModule/AttendanceModule;
    // VerifiedIdentityModule imports ONLY Auth/Rbac/Audit and reads via the raw PRISMA — never
    // TemplatesModule — so this is acyclic). required-steps.service.ts delegates IDENTITY_CHECK
    // to the port; the safe-default RecordedIdentityVerdictAdapter stays the documented fallback.
    VerifiedIdentityModule,
  ],
  controllers: [TemplatesAdminController, RequiredStepsController],
  providers: [
    // The real 002 port + the post-create selection bridge.
    MeetingTemplateResolver,
    { provide: MEETING_TEMPLATE_PORT, useExisting: MeetingTemplateResolver },
    MeetingSelectionRegistry,
    TemplatesSelectionService,
    { provide: APP_INTERCEPTOR, useClass: TemplateSelectionInterceptor },
    // The required-step gate + the public satisfy/list surface.
    RequiredStepsService,
    // Feature 012 (T051) — the 011 stub→real replacement: a CONSENT required step is now
    // SATISFIED only on a genuine acceptance (was always ALLOWED). The no-policy /
    // no-CONSENT-step path stays ALLOWED. The safe default is retained as the documented
    // fallback for the no-required-consent path.
    { provide: TEMPLATE_CONSENT_GATE_PORT, useExisting: TemplateConsentGateAdapter },
    AllowAfterNoticeTemplateConsentGateAdapter,
    // Feature 013 (T054) — the ATTENDANCE/CERTIFICATE verdict seam, repointed to the real
    // attendance-owned AttendanceVerdictAdapter (ALLOWED only once finalized / issued; the
    // ConsentModule→Templates TEMPLATE_CONSENT_GATE_PORT precedent). RequiredStepsService /
    // MeetingRequiredStep are UNCHANGED (Article XI). The safe-default
    // RecordedAttendanceVerdictAdapter is retained as the documented no-engine fallback.
    { provide: ATTENDANCE_VERDICT_PORT, useExisting: AttendanceVerdictAdapter },
    RecordedAttendanceVerdictAdapter,
    // Feature 029 — the IDENTITY_CHECK verdict seam, repointed to the real verified-identity-
    // owned IdentityVerdictAdapter (ALLOWED only once a subject is VERIFIED; the
    // ConsentModule→Templates / AttendanceModule→Templates precedent). RequiredStepsService /
    // MeetingRequiredStep are UNCHANGED (Article XI). The safe-default
    // RecordedIdentityVerdictAdapter is retained as the documented no-engine fallback.
    { provide: IDENTITY_VERDICT_PORT, useExisting: IdentityVerdictAdapter },
    RecordedIdentityVerdictAdapter,
    TemplateRequiredStepGateAdapter,
    // The three meeting-keyed adapters (005/006/008) + their port bindings — exported
    // so the consuming modules repoint to them.
    TemplateBackedSharePolicyAdapter,
    TemplateBackedChatPolicyAdapter,
    TemplateBackedRecordingPolicyAdapter,
    { provide: TEMPLATE_SHARE_POLICY_PORT, useExisting: TemplateBackedSharePolicyAdapter },
    { provide: TEMPLATE_CHAT_POLICY_PORT, useExisting: TemplateBackedChatPolicyAdapter },
    {
      provide: RECORDING_TEMPLATE_POLICY_PORT,
      useExisting: TemplateBackedRecordingPolicyAdapter,
    },
    // The admin catalog + the seed.
    TemplatesAdminService,
    TemplatesSeedService,
  ],
  exports: [
    MEETING_TEMPLATE_PORT,
    MeetingTemplateResolver,
    TemplateBackedSharePolicyAdapter,
    TemplateBackedChatPolicyAdapter,
    TemplateBackedRecordingPolicyAdapter,
    TemplateRequiredStepGateAdapter,
    RequiredStepsService,
    TemplatesSeedService,
    TEMPLATE_SHARE_POLICY_PORT,
    TEMPLATE_CHAT_POLICY_PORT,
    RECORDING_TEMPLATE_POLICY_PORT,
  ],
})
export class TemplatesModule {}
