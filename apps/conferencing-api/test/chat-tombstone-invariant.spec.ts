/**
 * T053 — CRITICAL PATH (SC-009, FR-018): the tombstone-not-erase invariant isolated.
 * After a moderation tombstone the ChatMessage row, its author / createdAt / scope /
 * correlationId, its ChatMessageRecipient party rows (for a private), and the
 * ChatModerationEvent + the chat.message_deleted audit event ALL survive with only
 * the body + fileRef nulled. There is NO application code path that DELETEs a
 * ChatMessage row — tombstone is the only removal. The record that a message existed
 * destroyed through the application (storage hardening is 009's). The load-bearing
 * compliance assertion.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ChatModerationService } from '../src/chat/chat-moderation.service.js';
import { deleteMessage, makeAssistant, postPrivate, setChatPolicy } from './chat-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { connectedHost, joinParticipant } from './media-helpers.js';

describe('Chat tombstone-not-erase invariant (T053, SC-009)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a moderation tombstone retains the row + all metadata + recipients + records, only body/fileRef nulled', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    // Enable host↔participant private so we can create a PRIVATE message with parties.
    const participant = await joinParticipant(h, meeting, 'Client');
    await setChatPolicy(h, hostToken, meeting.id, { allowHostParticipantPrivate: true });
    const sent = await postPrivate(h, hostToken, meeting.id, [participant.participantId], {
      body: 'private secret',
      fileRef: 'file:p',
    });
    const messageId = sent.body['id'] as string;

    const before = await h.prisma.chatMessage.findUniqueOrThrow({
      where: { id: messageId },
      include: { recipients: true },
    });
    const recipientCount = before.recipients.length;
    expect(recipientCount).toBeGreaterThanOrEqual(2);

    await deleteMessage(h, hostToken, meeting.id, messageId);

    const after = await h.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: { recipients: true },
    });
    // The row STILL EXISTS.
    expect(after).not.toBeNull();
    // Body + fileRef nulled.
    expect(after!.body).toBeNull();
    expect(after!.fileRef).toBeNull();
    // Metadata retained.
    expect(after!.authorResolvedIdentityKey).toBe(before.authorResolvedIdentityKey);
    expect(after!.createdAt.getTime()).toBe(before.createdAt.getTime());
    expect(after!.scope).toBe('PRIVATE');
    expect(after!.correlationId).toBe(before.correlationId);
    // The party rows survive.
    expect(after!.recipients.length).toBe(recipientCount);

    // The ChatModerationEvent + the audit event survive.
    const channel = await h.prisma.chatChannel.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const modEvents = await h.prisma.chatModerationEvent.findMany({
      where: {
        chatChannelId: channel.id,
        targetMessageId: messageId,
        eventType: 'MESSAGE_DELETED',
      },
    });
    expect(modEvents.length).toBeGreaterThanOrEqual(1);
    const audited = await findAuditEvents(h, {
      action: 'chat.message_deleted',
      targetId: messageId,
    });
    expect(audited.length).toBeGreaterThanOrEqual(1);
  });

  it('the moderation service exposes NO row-delete path — tombstone is the only removal', () => {
    const service = h.app.get(ChatModerationService);
    const proto = Object.getPrototypeOf(service) as Record<string, unknown>;
    const methodNames = Object.getOwnPropertyNames(proto);
    // No method deletes a ChatMessage row; the only mutation is `tombstone`.
    expect(methodNames).toContain('tombstone');
    for (const name of methodNames) {
      expect(name.toLowerCase()).not.toMatch(/^(deleterow|harddelete|erase|purge|destroy)/);
    }
    // The service source never calls prisma.chatMessage.delete / deleteMany.
    const source = service.tombstone.toString() + service.moderateDelete.toString();
    expect(source).not.toMatch(/chatMessage\.delete\b/);
    expect(source).not.toMatch(/chatMessage\.deleteMany\b/);
  });

  it('makeAssistant helper compiles into the matrix path (sanity)', async () => {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const assistant = await joinParticipant(h, meeting, 'Assistant');
    await makeAssistant(h, meeting, assistant.participantId);
    const row = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: assistant.participantId },
    });
    expect(row.participantRole).toBe('OBSERVER');
  });
});
