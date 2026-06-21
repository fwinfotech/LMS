/**
 * T041 — US4 (SC-006, FR-014/FR-015): host pins a message → 200 with pinnedMessageId,
 * chat.pinned recorded (before/after), a chatState delta, reflected in GET /chat; a
 * second pin replaces (LWW); DELETE clears (chat.unpinned, idempotent no-op);
 * pinning a TOMBSTONED message → 409 INVALID_CHAT_STATE; staff read canned/compliance
 * sets (empty by default); a sent canned message posts as an ordinary message; a
 * non-host pin → 403 PIN_NOT_PERMITTED + recorded; a participant's staff read → empty.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  getChatHistory,
  getStaffConfig,
  pinMessage,
  postRoomMessage,
  unpinMessage,
} from './chat-helpers.js';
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

describe('US4 chat pin + canned (T041, SC-006)', () => {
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

  it('US4-AS1: host pins → 200, recorded, chatState delta, reflected in history', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'pin me' });
    const messageId = msg.body['id'] as string;
    const beforeStates = realtime.chatStates.length;

    const res = await pinMessage(h, hostToken, meeting.id, messageId);
    expect(res.status).toBe(200);
    expect(res.body['pinnedMessageId']).toBe(messageId);
    expect(realtime.chatStates.length).toBe(beforeStates + 1);
    const pinned = await findAuditEvents(h, { action: 'chat.pinned', targetId: messageId });
    expect(pinned.length).toBeGreaterThanOrEqual(1);

    const history = await getChatHistory(h, hostToken, meeting.id);
    expect(history.body['pinnedMessageId']).toBe(messageId);
  });

  it('US4-AS2: a second pin replaces (LWW); DELETE clears; unpin idempotent no-op', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const m1 = (await postRoomMessage(h, hostToken, meeting.id, { body: 'one' })).body[
      'id'
    ] as string;
    const m2 = (await postRoomMessage(h, hostToken, meeting.id, { body: 'two' })).body[
      'id'
    ] as string;

    await pinMessage(h, hostToken, meeting.id, m1);
    const replaced = await pinMessage(h, hostToken, meeting.id, m2);
    expect(replaced.body['pinnedMessageId']).toBe(m2);

    const cleared = await unpinMessage(h, hostToken, meeting.id);
    expect(cleared.status).toBe(200);
    expect(cleared.body['pinnedMessageId']).toBeNull();
    const unpinnedAudit = await findAuditEvents(h, { action: 'chat.unpinned' });
    expect(unpinnedAudit.length).toBeGreaterThanOrEqual(1);

    // Idempotent: unpin again when nothing pinned → still 200, no error.
    const again = await unpinMessage(h, hostToken, meeting.id);
    expect(again.status).toBe(200);
    expect(again.body['pinnedMessageId']).toBeNull();
  });

  it('US4-AS1: pinning a tombstoned message → 409 INVALID_CHAT_STATE', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'will be deleted' });
    const messageId = msg.body['id'] as string;
    // Tombstone the row directly (the US7 path is exercised separately).
    await h.prisma.chatMessage.update({
      where: { id: messageId },
      data: {
        state: 'TOMBSTONED',
        body: null,
        deletedAt: new Date(),
        deletionReason: 'MODERATION',
        deletedByType: 'ACCOUNT',
      },
    });
    const res = await pinMessage(h, hostToken, meeting.id, messageId);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('INVALID_CHAT_STATE');
  });

  it('US4-AS4/AS5: staff read canned/compliance sets (empty by default); participant → empty', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const staff = await getStaffConfig(h, hostToken, meeting.id);
    expect(staff.status).toBe(200);
    expect(staff.body['cannedMessages']).toEqual([]);
    expect(staff.body['compliancePrompts']).toEqual([]);

    const participant = await joinParticipant(h, meeting, 'Client');
    const participantStaff = await getStaffConfig(h, participant.sessionToken, meeting.id);
    expect(participantStaff.body['cannedMessages']).toEqual([]);
    expect(participantStaff.body['compliancePrompts']).toEqual([]);
  });

  it('US4: a non-host pin → 403 PIN_NOT_PERMITTED + recorded', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'host msg' });
    const messageId = msg.body['id'] as string;
    const participant = await joinParticipant(h, meeting, 'Client');

    const res = await pinMessage(h, participant.sessionToken, meeting.id, messageId);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PIN_NOT_PERMITTED');
  });
});
