import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import { ResolvedSnapshotConfigSchema, type TemplateMessage } from '@repo/conferencing-domain';

import type {
  CannedMessage,
  CompliancePrompt,
  TemplateChatPolicy,
  TemplateChatPolicyPort,
} from '../chat/template-chat-policy.port.js';
import { PRISMA } from '../database/database.module.js';

/**
 * T038 — the REAL TemplateChatPolicyPort (replaces 006's DefaultChatPolicyAdapter,
 * interface UNCHANGED). Reads Meeting.appliedTemplateConfig via the RAW PrismaClient,
 * validates with Zod, and maps the config's i18n-key-based cannedMessages /
 * compliancePrompts into the port's { id, label, body, scope } shape where label/body
 * carry the i18n KEYS (labelKey/bodyKey) — the surface resolves them per locale
 * (FR-022) — and announceMode ← config.chat.announceMode. No snapshot / no chat slice
 * ⇒ the safe default { HOST_ONLY, [], [] }. Captures NO consent (012 owns acceptance);
 * reads the SNAPSHOT so a later edit cannot retroactively change the result (SC-002).
 */
@Injectable()
export class TemplateBackedChatPolicyAdapter implements TemplateChatPolicyPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async defaultPolicyFor(meetingId: string): Promise<TemplateChatPolicy> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { appliedTemplateConfig: true },
    });
    const parsed = ResolvedSnapshotConfigSchema.safeParse(meeting?.appliedTemplateConfig);
    if (!parsed.success) {
      return { announceMode: 'HOST_ONLY', cannedMessages: [], compliancePrompts: [] };
    }
    const chat = parsed.data.chat;
    return {
      announceMode: chat.announceMode,
      cannedMessages: chat.cannedMessages.map(toCanned),
      compliancePrompts: chat.compliancePrompts.map(toCompliance),
    };
  }
}

/** The i18n keys ride as `label`/`body` — the chat surface resolves them per locale. */
function toCanned(m: TemplateMessage): CannedMessage {
  return { id: m.id, label: m.labelKey, body: m.bodyKey, scope: m.scope };
}

function toCompliance(m: TemplateMessage): CompliancePrompt {
  return { id: m.id, label: m.labelKey, body: m.bodyKey, scope: m.scope };
}
