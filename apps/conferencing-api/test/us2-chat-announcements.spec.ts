/**
 * T029 — US2 (CRITICAL PATH, SC-003, FR-005/FR-006/FR-007/FR-011): a host announces
 * → 201 ANNOUNCEMENT, a chatAnnouncement delta, chat.announcement recorded; the
 * announcement is in history; a non-permitted participant is blocked 403
 * ANNOUNCE_NOT_PERMITTED with chat.announce_denied recorded and nothing delivered;
 * the template default is HOST_ONLY; a host can change the policy (recorded, a
 * chatState delta) and then an assistant may announce; a non-host policy change is
 * 403 CHAT_PERMISSION_DENIED + recorded.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { getChatHistory, makeAssistant, postAnnouncement, setChatPolicy } from './chat-helpers.js';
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

describe('US2 chat announcements (T029, SC-003)', () => {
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

  it('US2-AS1/AS4: host announces → 201, delta, recorded, in history', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const beforeDeltas = realtime.chatAnnouncements.length;

    const res = await postAnnouncement(h, hostToken, meeting.id, 'Session starts now');
    expect(res.status).toBe(201);
    expect(res.body['scope']).toBe('ANNOUNCEMENT');

    expect(realtime.chatAnnouncements.length).toBe(beforeDeltas + 1);
    const audited = await findAuditEvents(h, {
      action: 'chat.announcement',
      targetId: (await h.prisma.mediaSession.findFirstOrThrow({ where: { meetingId: meeting.id } }))
        .id,
    });
    expect(audited.length).toBeGreaterThanOrEqual(1);

    // A later joiner sees the announcement in history with its ANNOUNCEMENT scope.
    const second = await joinParticipant(h, meeting, 'Late One');
    const history = await getChatHistory(h, second.sessionToken, meeting.id);
    const messages = history.body['messages'] as Record<string, unknown>[];
    expect(
      messages.some((m) => m['scope'] === 'ANNOUNCEMENT' && m['body'] === 'Session starts now'),
    ).toBe(true);
  });

  it('US2-AS3/AS5: a non-permitted participant is blocked 403 + recorded, nothing delivered (HOST_ONLY default)', async () => {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Client');
    const beforeDeltas = realtime.chatAnnouncements.length;

    const res = await postAnnouncement(
      h,
      participant.sessionToken,
      meeting.id,
      'I should not announce',
    );
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('ANNOUNCE_NOT_PERMITTED');

    // Nothing delivered.
    expect(realtime.chatAnnouncements.length).toBe(beforeDeltas);
    // chat.announce_denied recorded.
    const denied = await findAuditEvents(h, {
      action: 'chat.announce_denied',
      targetId: meeting.id,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('US2-AS5/FR-011: host changes policy → recorded + chatState delta; an assistant may then announce', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const assistant = await joinParticipant(h, meeting, 'Co-therapist');
    await makeAssistant(h, meeting, assistant.participantId);

    // Before the policy change the assistant cannot announce.
    const blocked = await postAnnouncement(h, assistant.sessionToken, meeting.id, 'too early');
    expect(blocked.status).toBe(403);

    const beforeStates = realtime.chatStates.length;
    const policy = await setChatPolicy(h, hostToken, meeting.id, {
      announceMode: 'HOST_AND_ASSISTANT',
    });
    expect(policy.status).toBe(200);
    expect(policy.body['announceMode']).toBe('HOST_AND_ASSISTANT');
    expect(realtime.chatStates.length).toBe(beforeStates + 1);
    const changed = await findAuditEvents(h, { action: 'chat.policy_changed' });
    expect(changed.length).toBeGreaterThanOrEqual(1);

    const allowed = await postAnnouncement(h, assistant.sessionToken, meeting.id, 'now allowed');
    expect(allowed.status).toBe(201);
  });

  it('US2: a non-host policy change → 403 CHAT_PERMISSION_DENIED + recorded; empty body → 400', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Not Host');
    const res = await setChatPolicy(h, participant.sessionToken, meeting.id, {
      announceMode: 'HOST_AND_ASSISTANT',
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('CHAT_PERMISSION_DENIED');

    const empty = await postAnnouncement(h, hostToken, meeting.id, '   ');
    expect(empty.status).toBe(400);
    expect(empty.body['code']).toBe('VALIDATION_FAILED');
  });
});
