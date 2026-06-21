/**
 * T035 — US3 (CRITICAL PATH, SC-004/SC-005, FR-008/FR-009/FR-010/FR-011/FR-012):
 * host↔assistant private always delivered to the two parties only; a host-governed
 * pair per policy; participant↔participant denied by default (403
 * PRIVATE_NOT_PERMITTED, nothing delivered, chat.private_denied recorded with the
 * pair NOT the body); a client bypass (raw call) is refused server-side; a non-party
 * never sees the conversation; the audit body is never written.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { getChatHistory, makeAssistant, postPrivate, setChatPolicy } from './chat-helpers.js';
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

describe('US3 chat private matrix (T035, SC-004/SC-005)', () => {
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

  it('US3-AS1: host↔assistant always → delivered to the two parties ONLY, recorded (scope+parties, not body)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const assistant = await joinParticipant(h, meeting, 'Co-therapist');
    await makeAssistant(h, meeting, assistant.participantId);
    const before = realtime.chatPrivates.length;

    const res = await postPrivate(h, hostToken, meeting.id, [assistant.participantId], {
      body: 'secret note',
    });
    expect(res.status).toBe(201);
    expect(res.body['scope']).toBe('PRIVATE');
    const recipients = res.body['recipients'] as Record<string, unknown>[];
    expect(recipients.length).toBeGreaterThanOrEqual(1);

    // ChatMessage + ChatMessageRecipient rows for sender + recipient.
    const row = await h.prisma.chatMessage.findUniqueOrThrow({
      where: { id: res.body['id'] as string },
      include: { recipients: true },
    });
    // Sender (host acct) + the assistant (guest) are both parties.
    expect(row.recipients.length).toBeGreaterThanOrEqual(2);
    const keys = row.recipients.map((r) => r.recipientResolvedIdentityKey);
    expect(keys.some((k) => k.startsWith('acct:'))).toBe(true);
    expect(keys.some((k) => k.startsWith('guest:'))).toBe(true);

    // Delivered to the parties' identity rooms only.
    expect(realtime.chatPrivates.length).toBe(before + 1);
    const delivery = realtime.chatPrivates.at(-1)!;
    expect(delivery.recipientKeys.some((k) => k.startsWith('guest:'))).toBe(true);

    // chat.private_message recorded — scope + parties, NEVER the body.
    const audited = await findAuditEvents(h, { action: 'chat.private_message' });
    expect(audited.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(audited[0]!.newValue)).not.toMatch(/secret note/);
  });

  it('US3-AS3: participant↔participant denied by default → 403, nothing delivered, recorded (no body)', async () => {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Client One');
    const p2 = await joinParticipant(h, meeting, 'Client Two');
    const before = realtime.chatPrivates.length;

    const res = await postPrivate(h, p1.sessionToken, meeting.id, [p2.participantId], {
      body: 'between clients',
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PRIVATE_NOT_PERMITTED');
    expect(realtime.chatPrivates.length).toBe(before); // nothing delivered

    const denied = await findAuditEvents(h, { action: 'chat.private_denied' });
    expect(denied.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(denied[0]!.newValue)).not.toMatch(/between clients/);
  });

  it('US3-AS2: host-governed pair per policy — denied off, delivered on', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Client');

    // Off by default → denied.
    const off = await postPrivate(h, hostToken, meeting.id, [participant.participantId], {
      body: 'hi client',
    });
    expect(off.status).toBe(403);

    // Host enables host↔participant private.
    await setChatPolicy(h, hostToken, meeting.id, { allowHostParticipantPrivate: true });
    const on = await postPrivate(h, hostToken, meeting.id, [participant.participantId], {
      body: 'hi client',
    });
    expect(on.status).toBe(201);
  });

  it('US3-AS4/SC-005: a non-party never sees the conversation; a party does (server-side scope)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const assistant = await joinParticipant(h, meeting, 'Assistant');
    await makeAssistant(h, meeting, assistant.participantId);
    const bystander = await joinParticipant(h, meeting, 'Bystander');

    const sent = await postPrivate(h, hostToken, meeting.id, [assistant.participantId], {
      body: 'eyes only',
    });
    expect(sent.status).toBe(201);
    const privateId = sent.body['id'] as string;

    // The bystander's history excludes the private conversation.
    const bystanderHistory = await getChatHistory(h, bystander.sessionToken, meeting.id);
    const bystanderMessages = bystanderHistory.body['messages'] as Record<string, unknown>[];
    expect(bystanderMessages.some((m) => m['id'] === privateId)).toBe(false);

    // A party (the assistant) DOES see it.
    const assistantHistory = await getChatHistory(h, assistant.sessionToken, meeting.id);
    const assistantMessages = assistantHistory.body['messages'] as Record<string, unknown>[];
    expect(assistantMessages.some((m) => m['id'] === privateId)).toBe(true);
  });

  it('US3 client bypass: a raw call to a forbidden recipient is refused server-side (not the UI)', async () => {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'A');
    const p2 = await joinParticipant(h, meeting, 'B');
    // A manipulated client addressing a forbidden pair: still refused at the auth layer.
    const res = await postPrivate(h, p1.sessionToken, meeting.id, [p2.participantId], {
      body: 'bypass attempt',
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PRIVATE_NOT_PERMITTED');
  });

  it('US3: empty/no-recipients → 400; a recipient not in this room → 404', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const assistant = await joinParticipant(h, meeting, 'Assistant');
    await makeAssistant(h, meeting, assistant.participantId);

    const empty = await postPrivate(h, hostToken, meeting.id, [assistant.participantId], {
      body: '   ',
    });
    expect(empty.status).toBe(400);

    const noRecipients = await postPrivate(h, hostToken, meeting.id, [], { body: 'hi' });
    expect(noRecipients.status).toBe(400);

    const notInRoom = await postPrivate(
      h,
      hostToken,
      meeting.id,
      ['00000000-0000-4000-8000-000000000000'],
      { body: 'hi' },
    );
    expect(notInRoom.status).toBe(404);
  });
});
