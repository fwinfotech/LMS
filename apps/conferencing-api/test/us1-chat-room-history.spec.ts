/**
 * T020 — US1 (SC-001, FR-001/FR-003/FR-004/FR-024): a connected participant posts
 * a room message → 201 ChatMessageDto (ROOM, attributed, timestamped), a persisted
 * ACTIVE row, a chatMessage realtime delta, and NO audit event (history, not audit,
 * FR-027). A later joiner reads it from history; a guest is attributed by their
 * resolved identity; empty/over-length/no-body+no-ref is 400 with nothing posted;
 * foreign/terminal cases map to 404/403/409. The SFU + socket are mocked.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { endSession, getChatHistory, postRoomMessage } from './chat-helpers.js';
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

describe('US1 chat room + history (T020, SC-001)', () => {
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

  it('US1-AS1: a connected participant posts a room message → 201, persisted, delta, NO audit', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const before = realtime.chatMessages.length;

    const res = await postRoomMessage(h, hostToken, meeting.id, { body: '  hello room  ' });
    expect(res.status).toBe(201);
    expect(res.body['scope']).toBe('ROOM');
    expect(res.body['state']).toBe('ACTIVE');
    expect(res.body['body']).toBe('hello room'); // trimmed
    const author = res.body['author'] as Record<string, unknown>;
    expect(author['role']).toBe('HOST');
    expect(typeof res.body['createdAt']).toBe('string');
    expect(typeof res.body['correlationId']).toBe('string');

    const row = await h.prisma.chatMessage.findUniqueOrThrow({
      where: { id: res.body['id'] as string },
    });
    expect(row.state).toBe('ACTIVE');
    expect(row.scope).toBe('ROOM');

    // A chatMessage delta was published to the room.
    expect(realtime.chatMessages.length).toBe(before + 1);
    expect(realtime.chatMessages.at(-1)?.meetingId).toBe(meeting.id);

    // NO audit event for an ordinary room message (history, not audit, FR-027).
    // Scope to THIS test's org so unrelated suites' announcement events sharing
    // the dev DB cannot leak into the count (the suites run sequentially, FR-027).
    const audited = await findAuditEvents(h, {
      action: 'chat.announcement',
      organizationId: org.orgId,
    });
    expect(audited.length).toBe(0);
    // No chat.* audit at all for the post.
    const channel = await h.prisma.chatChannel.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const mod = await h.prisma.chatModerationEvent.findMany({
      where: { chatChannelId: channel.id },
    });
    expect(mod.length).toBe(0);
  });

  it('US1-AS1/AS2: history returns the message attributed; a later joiner reads it authoritatively', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await postRoomMessage(h, hostToken, meeting.id, { body: 'first message' });

    const own = await getChatHistory(h, hostToken, meeting.id);
    expect(own.status).toBe(200);
    const messages = own.body['messages'] as Record<string, unknown>[];
    expect(messages.some((m) => m['body'] === 'first message')).toBe(true);

    // A second participant who opens the panel later reads the prior message.
    const second = await joinParticipant(h, meeting, 'Later Joiner');
    const later = await getChatHistory(h, second.sessionToken, meeting.id);
    expect(later.status).toBe(200);
    const laterMessages = later.body['messages'] as Record<string, unknown>[];
    expect(laterMessages.some((m) => m['body'] === 'first message')).toBe(true);
  });

  it('US1-AS5: a guest author is attributed to their resolved guest identity', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    void hostToken;
    const guest = await joinParticipant(h, meeting, 'Therapy Client');
    const res = await postRoomMessage(h, guest.sessionToken, meeting.id, { body: 'guest hi' });
    expect(res.status).toBe(201);
    const author = res.body['author'] as Record<string, unknown>;
    expect(String(author['resolvedIdentityKey'])).toMatch(/^guest:/);
    expect(author['role']).toBe('PARTICIPANT');
  });

  it('US1-AS6/FR-004: empty/over-length/no-body+no-ref → 400 with nothing posted', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const channel = await h.prisma.chatChannel.findFirst({ where: { meetingId: meeting.id } });
    const countBefore =
      channel !== null
        ? await h.prisma.chatMessage.count({ where: { chatChannelId: channel.id } })
        : 0;

    const empty = await postRoomMessage(h, hostToken, meeting.id, { body: '   ' });
    expect(empty.status).toBe(400);
    expect(empty.body['code']).toBe('VALIDATION_FAILED');

    const tooLong = await postRoomMessage(h, hostToken, meeting.id, { body: 'x'.repeat(5000) });
    expect(tooLong.status).toBe(400);

    const noBody = await postRoomMessage(h, hostToken, meeting.id, {});
    expect(noBody.status).toBe(400);

    const channelAfter = await h.prisma.chatChannel.findFirst({ where: { meetingId: meeting.id } });
    const countAfter =
      channelAfter !== null
        ? await h.prisma.chatMessage.count({ where: { chatChannelId: channelAfter.id } })
        : 0;
    expect(countAfter).toBe(countBefore);
  });

  it('US1: a bad token → 403 INVALID_TOKEN; a terminal room → 409', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const bad = await postRoomMessage(h, 'not-a-token', meeting.id, { body: 'hi' });
    expect(bad.status).toBe(403);
    expect(bad.body['code']).toBe('INVALID_TOKEN');

    await endSession(h, meeting);
    const terminal = await postRoomMessage(h, hostToken, meeting.id, { body: 'after end' });
    expect(terminal.status).toBe(409);
    expect(String(terminal.body['code'])).toMatch(
      /MEDIA_SESSION_NOT_ACTIVE|MEETING_ENDED|MEETING_CANCELLED/,
    );
  });
});
