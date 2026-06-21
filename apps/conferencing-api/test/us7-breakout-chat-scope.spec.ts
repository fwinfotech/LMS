/**
 * T063 — US7 (SC-009, FR-014): breakout-scoped chat is feature 006's chat scoped to
 * the breakout channel via the BreakoutChatScopePort seam. With the port bound to a
 * stub reporting the channel available, a member in a breakout sees chatScope.available
 * = true; a non-member (and a participant in the main room) does not; this feature
 * builds NO chat store (only the seam is the integration point); with the DEFAULT
 * UnavailableBreakoutChatAdapter, breakout media/membership still function (safe
 * degradation) and chat is simply unavailable.
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BREAKOUT_CHAT_SCOPE_PORT } from '../src/breakout/breakout-chat-scope.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  getMyPlacement,
  openBreakouts,
  roomIdByName,
} from './breakout-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

/** A stub reporting the breakout chat channel available (006 seam bound). */
@Injectable()
class AvailableBreakoutChatAdapter {
  async scopeFor(
    meetingId: string,
    roomId: string,
  ): Promise<{ channelAvailable: boolean; channelKey: string | null }> {
    void meetingId;
    return { channelAvailable: true, channelKey: `brk:${roomId}` };
  }
}

describe('US7 breakout chat scope — seam bound (T063, SC-009)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: BREAKOUT_CHAT_SCOPE_PORT, useClass: AvailableBreakoutChatAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US7-AS1/AS5: a member in a breakout sees chatScope.available; no chat store is written', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const member = await joinParticipant(h, meeting, 'ChatMember');
    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'Chatty' },
      { name: 'Other' },
    ]);
    const room = roomIdByName(open.body, 'Chatty');
    await assignToBreakout(h, hostToken, meeting.id, member.participantId, room);

    const me = await getMyPlacement(h, member.sessionToken, meeting.id);
    const scope = me.body['chatScope'] as { available: boolean; channelKey: string | null };
    expect(scope.available).toBe(true);
    expect(scope.channelKey).toBe(`brk:${room}`);

    // No new chat table row was created by the breakout module (006 owns the store).
    const channels = await h.prisma.chatChannel.count({ where: { meetingId: meeting.id } });
    // A chat channel may exist from the 006 ensureChannel path only if chat was used;
    // the breakout flow never creates one — assert the breakout did not write chat.
    expect(channels).toBe(0);
  });

  it('US7-AS2/AS4: a non-member (main room) does NOT see the breakout chat scope', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const member = await joinParticipant(h, meeting, 'CM');
    const outsider = await joinParticipant(h, meeting, 'CO');
    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'Scoped' },
      { name: 'Other' },
    ]);
    const room = roomIdByName(open.body, 'Scoped');
    await assignToBreakout(h, hostToken, meeting.id, member.participantId, room);

    const me = await getMyPlacement(h, outsider.sessionToken, meeting.id);
    const scope = me.body['chatScope'] as { available: boolean };
    expect(scope.available).toBe(false);
  });
});

describe('US7 breakout chat scope — default no-op (T063, SC-009/safe degradation)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US7-AS6: with the default UnavailableBreakoutChatAdapter, media/membership work; chat unavailable', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const member = await joinParticipant(h, meeting, 'DegradeMember');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const room = roomIdByName(open.body, 'A');
    // Assign succeeds (no error) — the media plane works without chat.
    const assign = await assignToBreakout(h, hostToken, meeting.id, member.participantId, room);
    expect(assign.status).toBe(200);

    const me = await getMyPlacement(h, member.sessionToken, meeting.id);
    expect(me.body['roomId']).toBe(room);
    const scope = me.body['chatScope'] as { available: boolean };
    expect(scope.available).toBe(false);
  });
});
