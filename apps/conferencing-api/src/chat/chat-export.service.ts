import { HttpStatus, Injectable } from '@nestjs/common';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ChatEvents } from '../audit/chat-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { toChatExportMessage } from './chat.mappers.js';
import type { ChatExportDto, ChatExportMessageDto } from './dto/chat.dto.js';

/**
 * T064 — the compliance-export service (US8). Composes the artifact ON DEMAND from
 * ChatMessage (+ recipients) via the request-scoped TenantPrismaService (tenant
 * isolation at the data-access layer — a session in another org is NOT_FOUND).
 * Lists EVERY message ordered by createdAt incl. tombstoned (shown as deleted with
 * metadata, no body/fileRef), includes PRIVATE bodies + parties (the compliance
 * role is authorized — FR-023), and records chat.exported IN-HANDLER (after the
 * @RequirePermission('chat:export') guard has passed). The DENIAL path is the
 * guard's standard access.denied event BEFORE this runs (the feature-001/002
 * convention) — no chat-specific denial here. No export blob is persisted (R4).
 */
@Injectable()
export class ChatExportService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
  ) {}

  async exportSession(input: {
    actor: RequestActor;
    meetingId: string;
    correlationId: string;
  }): Promise<ChatExportDto> {
    // The meeting must be visible to this org (tenant-scoped); else NOT_FOUND.
    const meeting = await this.tenantPrisma.tenant.meeting.findFirst({
      where: { id: input.meetingId },
      select: { id: true },
    });
    if (meeting === null) throw notFound();

    const channel = await this.tenantPrisma.tenant.chatChannel.findFirst({
      where: { meetingId: input.meetingId },
      select: { id: true },
    });

    const messages: ChatExportMessageDto[] = [];
    if (channel !== null) {
      const rows = await this.tenantPrisma.tenant.chatMessage.findMany({
        where: { chatChannelId: channel.id },
        include: { recipients: true },
        orderBy: { createdAt: 'asc' },
      });
      for (const row of rows) {
        messages.push(toChatExportMessage(row, row.recipients));
      }
    }

    const exportedAt = new Date();
    const exportedByActor = `acct:${input.actor.accountId}`;

    await this.audit.record(
      ChatEvents.exported({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: input.actor.accountId },
        meetingId: input.meetingId,
        messageCount: messages.length,
        correlationId: input.correlationId,
      }),
    );

    return {
      meetingId: input.meetingId,
      exportedByActor,
      exportedAt: exportedAt.toISOString(),
      correlationId: input.correlationId,
      messageCount: messages.length,
      messages,
    };
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
