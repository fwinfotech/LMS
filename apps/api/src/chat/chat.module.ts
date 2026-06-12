import { Module } from '@nestjs/common';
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
  RETENTION_POLICY_PORT,
  DefaultRetentionPolicyAdapter,
} from './retention-policy.port.js';
import {
  TEMPLATE_CHAT_POLICY_PORT,
  DefaultChatPolicyAdapter,
} from './template-chat-policy.port.js';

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
  imports: [AuthModule, RbacModule, AuditModule, MediaModule, FilesModule],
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
    { provide: TEMPLATE_CHAT_POLICY_PORT, useClass: DefaultChatPolicyAdapter },
    { provide: RETENTION_POLICY_PORT, useClass: DefaultRetentionPolicyAdapter },
    // Feature 010 owns files — the FILE_LINK_PORT binding is repointed from 006's
    // UnavailableFileLinkAdapter to the files-owned FilesFileLinkAdapter (the
    // interface is UNCHANGED, chat.service.ts is UNCHANGED, Article XI). A chat
    // fileRef now resolves to REAL per-viewer access decided by the file owner.
    { provide: FILE_LINK_PORT, useClass: FilesFileLinkAdapter },
  ],
})
export class ChatModule {}
