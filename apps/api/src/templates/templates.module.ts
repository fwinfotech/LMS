import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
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
  imports: [AuthModule, RbacModule, AuditModule],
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
    {
      provide: TEMPLATE_CONSENT_GATE_PORT,
      useClass: AllowAfterNoticeTemplateConsentGateAdapter,
    },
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
