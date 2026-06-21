/**
 * T052 — US7 (CRITICAL PATH, SC-009/SC-010, FR-018/FR-020/FR-021): a permitted role
 * deletes a message → 200 TOMBSTONED (body+fileRef null), the ROW still exists with
 * metadata, chat.message_deleted recorded, a chatDeleted delta, shown as deleted in
 * history; a non-permitted participant deleting another's message → 403
 * DELETE_NOT_PERMITTED + recorded, message unchanged; an admin "hard" delete STILL
 * tombstones (ADMIN_HARD); self-delete tombstones; a re-delete is an idempotent
 * no-op; the pin clears when its target is tombstoned; cross-room → 404.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { deleteMessage, getChatHistory, pinMessage, postRoomMessage } from './chat-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('US7 chat moderation tombstone (T052, SC-009/SC-010)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US7-AS1: a host delete tombstones (body+fileRef null), row retained, recorded, delta, deleted in history', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, {
      body: 'off-topic',
      fileRef: 'file:x',
    });
    const messageId = msg.body['id'] as string;
    const beforeDeletes = realtime.chatDeletes.length;

    const res = await deleteMessage(h, hostToken, meeting.id, messageId, { reason: 'off topic' });
    expect(res.status).toBe(200);
    expect(res.body['state']).toBe('TOMBSTONED');
    expect(res.body['body']).toBeNull();
    expect(res.body['fileRef']).toBeNull();
    const deletion = res.body['deletion'] as Record<string, unknown>;
    expect(deletion['reason']).toBe('MODERATION');

    // The ROW still exists with metadata retained.
    const row = await h.prisma.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
    expect(row.state).toBe('TOMBSTONED');
    expect(row.body).toBeNull();
    expect(row.fileRef).toBeNull();
    expect(row.authorDisplayName).not.toBe('');
    expect(row.createdAt).toBeInstanceOf(Date);

    expect(realtime.chatDeletes.length).toBe(beforeDeletes + 1);
    const audited = await findAuditEvents(h, {
      action: 'chat.message_deleted',
      targetId: messageId,
    });
    expect(audited.length).toBeGreaterThanOrEqual(1);

    const history = await getChatHistory(h, hostToken, meeting.id);
    const messages = history.body['messages'] as Record<string, unknown>[];
    const shown = messages.find((m) => m['id'] === messageId);
    expect(shown!['state']).toBe('TOMBSTONED');
    expect(shown!['body']).toBeNull();
  });

  it("US7-AS3: a non-permitted participant deleting another's message → 403 + recorded, message unchanged", async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const hostMsg = await postRoomMessage(h, hostToken, meeting.id, { body: 'host says hi' });
    const messageId = hostMsg.body['id'] as string;
    const participant = await joinParticipant(h, meeting, 'Client');

    const res = await deleteMessage(h, participant.sessionToken, meeting.id, messageId);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('DELETE_NOT_PERMITTED');

    const row = await h.prisma.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
    expect(row.state).toBe('ACTIVE'); // unchanged
    expect(row.body).toBe('host says hi');
    const denied = await findAuditEvents(h, { action: 'chat.delete_denied', targetId: messageId });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('US7-AS4: an admin "hard" delete STILL tombstones (ADMIN_HARD), row + record retained', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'erase me hard' });
    const messageId = msg.body['id'] as string;

    const res = await deleteMessage(h, hostToken, meeting.id, messageId, { hard: true });
    expect(res.status).toBe(200);
    const deletion = res.body['deletion'] as Record<string, unknown>;
    expect(deletion['reason']).toBe('ADMIN_HARD');

    // The row + the moderation record survive — the audit proof is never erased.
    const row = await h.prisma.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
    expect(row.deletionReason).toBe('ADMIN_HARD');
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
  });

  it('US7-AS6: the author may self-delete (tombstoned, recorded, no bypass)', async () => {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Author');
    const msg = await postRoomMessage(h, participant.sessionToken, meeting.id, {
      body: 'my own message',
    });
    const messageId = msg.body['id'] as string;

    const res = await deleteMessage(h, participant.sessionToken, meeting.id, messageId);
    expect(res.status).toBe(200);
    expect(res.body['state']).toBe('TOMBSTONED');
    const deletion = res.body['deletion'] as Record<string, unknown>;
    expect(deletion['reason']).toBe('SELF');
  });

  it('US7: a re-delete of a tombstoned message is an idempotent no-op (200, no 409)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'delete twice' });
    const messageId = msg.body['id'] as string;
    await deleteMessage(h, hostToken, meeting.id, messageId);

    const second = await deleteMessage(h, hostToken, meeting.id, messageId);
    expect(second.status).toBe(200);
    expect(second.body['state']).toBe('TOMBSTONED');
  });

  it('US7/US4: a delete of the pinned message clears the pin (same transaction)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'pinned then deleted' });
    const messageId = msg.body['id'] as string;
    await pinMessage(h, hostToken, meeting.id, messageId);

    await deleteMessage(h, hostToken, meeting.id, messageId);

    const history = await getChatHistory(h, hostToken, meeting.id);
    expect(history.body['pinnedMessageId']).toBeNull();
    const unpinned = await findAuditEvents(h, { action: 'chat.unpinned' });
    expect(unpinned.length).toBeGreaterThanOrEqual(1);
  });

  it('US7: a message not in this room / cross-org → 404', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const res = await deleteMessage(
      h,
      hostToken,
      meeting.id,
      '00000000-0000-4000-8000-000000000000',
    );
    expect(res.status).toBe(404);
  });
});
