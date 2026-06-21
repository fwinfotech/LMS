import { Module } from '@nestjs/common';
import { AdminRetentionModule } from '../admin/admin-retention.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { FilesModule } from '../files/files.module.js';
import { FilesFileLinkAdapter } from '../files/files-file-link.adapter.js';
import { MediaModule } from '../media/media.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { ChatControlController } from './chat-control.controller.js';
import { ChatControlService } from './chat-control.service.js';
import { ChatExportController } from './chat-export.controller.js';
import { ChatExportService } from './chat-export.service.js';
import { ChatModerationService } from './chat-moderation.service.js';
import { ChatPrivateService } from './chat-private.service.js';
import { ChatRetentionSweeper } from './chat-retention.sweeper.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';
import { FILE_LINK_PORT } from './file-link.port.js';
import {
  TEMPLATE_CHAT_POLICY_PORT,
  DefaultChatPolicyAdapter,
} from './template-chat-policy.port.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { TemplateBackedChatPolicyAdapter } from '../templates/template-backed-chat-policy.adapter.js';

/**
 * T027 — ChatModule (feature 006), a 004 SIBLING module (NOT an extension of
 * MediaModule). Reuses — does not redefine — 004's `/session` gateway +
 * SessionRealtimePort (imported from MediaModule so chat publishes through the SAME
 * gateway), the AuditRecorder port (AuditModule), the public token-in-handler
 * pattern, and the @OrgScoped/TenantPrismaService pattern (RbacModule) for the
 * compliance export. ScheduleModule is mounted app-wide (app.module) so the
 * retention @Cron sweeper fires. Cross-feature seams (011/012, 014, 010) are bound
 * to safe-default adapters here. The SESSION_REALTIME_PORT binding is tolerant of
 * SESSION_REALTIME_ENABLED=false (no-op-safe): MediaModule provides it.
 */
@Module({
  // Feature 011 (T042) — TemplatesModule is imported to repoint the
  // TEMPLATE_CHAT_POLICY_PORT binding to the templates-owned
  // TemplateBackedChatPolicyAdapter (the FILE_LINK_PORT precedent; the interface +
  // the chat services are UNCHANGED). TemplatesModule imports only Auth/Rbac/Audit,
  // so this is acyclic.
  // Feature 014 (T029) — ChatModule imports AdminRetentionModule to repoint the
  // RETENTION_POLICY_PORT binding to the org-backed ChatRetentionAdapter (the
  // useExisting/cross-module pattern; the interface + the sweeper are UNCHANGED — the
  // org value flows through, the no-row path stays the env default). AdminRetentionModule
  // imports only Rbac/Audit, so this is acyclic.
  imports: [
    AuthModule,
    RbacModule,
    AuditModule,
    MediaModule,
    FilesModule,
    TemplatesModule,
    AdminRetentionModule,
  ],
  controllers: [
    ChatController,
    ChatControlController,
    ChatExportController,
  ],
  providers: [
    ChatService,
    ChatControlService,
    ChatPrivateService,
    ChatModerationService,
    ChatExportService,
    ChatRetentionSweeper,
    // Feature 011 (T042) — the 006 stub→real replacement: the chat policy now
    // reflects the meeting's template snapshot (announce default + niche canned/
    // compliance sets), was always HOST_ONLY + empty. The no-template path stays
    // HOST_ONLY + empty (the adapter's safe default when the snapshot has no chat
    // slice). DefaultChatPolicyAdapter is retained as the documented safe default.
    { provide: TEMPLATE_CHAT_POLICY_PORT, useExisting: TemplateBackedChatPolicyAdapter },
    DefaultChatPolicyAdapter,
    // RETENTION_POLICY_PORT is now bound to the org-backed ChatRetentionAdapter exported
    // by AdminRetentionModule (imported above) — feature 014's stub→real replacement.
    // Feature 010 owns files — the FILE_LINK_PORT binding is repointed from 006's
    // UnavailableFileLinkAdapter to the files-owned FilesFileLinkAdapter (the
    // interface is UNCHANGED, chat.service.ts is UNCHANGED, Article XI). A chat
    // fileRef now resolves to REAL per-viewer access decided by the file owner.
    { provide: FILE_LINK_PORT, useClass: FilesFileLinkAdapter },
  ],
})
export class ChatModule {}
