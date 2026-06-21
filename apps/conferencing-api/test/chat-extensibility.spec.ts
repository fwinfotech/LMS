/**
 * T086 — FR-031 / SC-016: the message + moderation/record model accommodates a
 * future assisted-moderation layer WITHOUT reshaping: the ChatModerationEventType /
 * ChatDeletionReason enums are open (a future automated actor is just a new
 * actorType/reason — additive), the tombstone primitive already carries
 * deletedByType/deletionReason so an automated deletion is a new reason value, and
 * NO automated moderation behavior/affordance exists at MVP/V1 (moderation is
 * manual). Also: NO message-edit endpoint exists (a correction is a new message;
 * removal is tombstoned — C9/FR-004). The design-review proof.
 */
import { ChatDeletionReason, ChatModerationEventType } from '@repo/conferencing-db';
import { CHAT_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

import { ChatEvents } from '../src/audit/chat-events.js';

describe('Chat extensibility (T086, FR-031/SC-016)', () => {
  it('the deletion-reason enum is open — SYSTEM (automated) and ADMIN_HARD are reasons, not reshapes', () => {
    // A future automated moderation deletion is a new reason VALUE on the same column.
    expect(ChatDeletionReason.RETENTION_EXPIRY).toBeDefined();
    expect(ChatDeletionReason.MODERATION).toBeDefined();
    expect(ChatDeletionReason.SELF).toBeDefined();
    expect(ChatDeletionReason.ADMIN_HARD).toBeDefined();
  });

  it('the moderation-event enum is open — an assisted-moderation type attaches additively', () => {
    // The current set covers manual moderation + retention; a V2 auto-moderation
    // type would be a new enum member (additive), reshaping nothing.
    const values = Object.values(ChatModerationEventType);
    expect(values).toContain('MESSAGE_DELETED');
    expect(values).toContain('RETENTION_DELETED');
    // No auto-moderation event type ships at MVP/V1.
    expect(values).not.toContain('AUTO_MODERATED');
    expect(values).not.toContain('PII_REDACTED');
  });

  it('the tombstone primitive already carries actor + reason so an automated deletion needs no reshape', () => {
    // The retention deletion is the SYSTEM actor with a reason — exactly the shape a
    // future automated moderation actor would reuse.
    const event = ChatEvents.retentionDeleted({
      organizationId: 'o',
      messageId: 'm',
      retentionDueAt: new Date().toISOString(),
      correlationId: 'c',
    });
    expect(event.actorType).toBe('SYSTEM');
    expect((event.newValue as Record<string, unknown>)['deletionReason']).toBe('RETENTION_EXPIRY');
  });

  it('NO auto-moderation audit action ships (moderation is manual at MVP/V1)', () => {
    expect((CHAT_ACTIONS as readonly string[]).includes('chat.auto_moderated')).toBe(false);
    expect((CHAT_ACTIONS as readonly string[]).includes('chat.pii_redacted')).toBe(false);
  });

  it('NO message-edit DTO/endpoint exists — a correction is a new message; removal is tombstoned (C9)', async () => {
    const dto = await import('../src/chat/dto/chat.dto.js');
    const exported = Object.keys(dto);
    // No Edit/Patch/Update message DTO is exported — there is no edit surface.
    expect(exported.some((n) => /Edit|Patch|UpdateMessage/i.test(n))).toBe(false);
  });
});
