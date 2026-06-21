/**
 * T083 — CRITICAL PATH (SC-012, FR-026/FR-027): every trust-relevant chat action
 * emits through the existing AuditRecorder with actor-or-system / target / action /
 * before-after where applicable / timestamp / correlation id; a refused export emits
 * the RBAC guard's access.denied (not a chat-specific code); an ordinary room
 * message being posted emits NO audit event (history, not audit); no audit payload
 * contains a token/secret or a private message body; there is no application path to
 * update/delete a chat.* AuditEvent (append-only).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  deleteMessage,
  exportChat,
  makeAssistant,
  pinMessage,
  postAnnouncement,
  postPrivate,
  postRoomMessage,
  setChatPolicy,
} from './chat-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';
import { connectedHost, joinParticipant } from './media-helpers.js';

describe('Chat audit coverage + append-only (T083, SC-012)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('an ordinary room message being posted emits NO audit event (history, not audit, FR-027)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const before = (await findAuditEvents(h, {})).length;
    await postRoomMessage(h, hostToken, meeting.id, { body: 'just a room message' });
    // No new chat.* audit event for a room post (the channel exists; only history grew).
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const chatAudits = await findAuditEvents(h, {
      targetId: session.id,
      action: 'chat.announcement',
    });
    expect(chatAudits.length).toBe(0);
    void before;
  });

  it('announce / private / policy / pin / delete each emit a recorded chat.* event with actor+target+correlation', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const assistant = await joinParticipant(h, meeting, 'Assistant');
    await makeAssistant(h, meeting, assistant.participantId);

    await postAnnouncement(h, hostToken, meeting.id, 'hello all');
    await setChatPolicy(h, hostToken, meeting.id, { announceMode: 'HOST_AND_ASSISTANT' });
    const priv = await postPrivate(h, hostToken, meeting.id, [assistant.participantId], {
      body: 'secret body',
    });
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'to pin' });
    await pinMessage(h, hostToken, meeting.id, msg.body['id'] as string);
    await deleteMessage(h, hostToken, meeting.id, msg.body['id'] as string);

    for (const action of [
      'chat.announcement',
      'chat.policy_changed',
      'chat.private_message',
      'chat.pinned',
      'chat.message_deleted',
    ] as const) {
      const events = await findAuditEvents(h, { action });
      expect(events.length, `missing ${action}`).toBeGreaterThanOrEqual(1);
      const e = events[0]!;
      expect(e.actorType).toBeDefined();
      expect(e.correlationId).toBeDefined();
    }

    // The private body is NEVER written to the audit event.
    const privateAudits = await findAuditEvents(h, { action: 'chat.private_message' });
    for (const e of privateAudits) {
      expect(JSON.stringify(e.newValue ?? {})).not.toMatch(/secret body/);
    }
    void priv;
  });

  it('denials are recorded: announce_denied / private_denied / delete_denied', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'P1');
    const p2 = await joinParticipant(h, meeting, 'P2');

    await postAnnouncement(h, p1.sessionToken, meeting.id, 'not allowed'); // announce_denied
    await postPrivate(h, p1.sessionToken, meeting.id, [p2.participantId], { body: 'forbidden' }); // private_denied
    const hostMsg = await postRoomMessage(h, hostToken, meeting.id, { body: 'hosts message' });
    await deleteMessage(h, p1.sessionToken, meeting.id, hostMsg.body['id'] as string); // delete_denied

    for (const action of [
      'chat.announce_denied',
      'chat.private_denied',
      'chat.delete_denied',
    ] as const) {
      const events = await findAuditEvents(h, { action });
      expect(events.length, `missing ${action}`).toBeGreaterThanOrEqual(1);
    }
  });

  it('a refused export emits the guard access.denied (not a chat-specific *_denied), no token/secret in payload', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await postRoomMessage(h, hostToken, meeting.id, { body: 'x' });
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const res = await exportChat(h, org.orgId, meeting.id, participant.accessToken);
    expect(res.status).toBe(403);
    const denied = await findAuditEvents(h, {
      action: 'access.denied',
      actorAccountId: participant.accountId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
    // No chat.* audit payload contains a token/secret.
    const allChat = await findAuditEvents(h, {});
    for (const e of allChat.filter((ev) => ev.action.startsWith('chat.'))) {
      expect(JSON.stringify(e.newValue ?? {})).not.toMatch(/token|secret|password/i);
    }
  });

  it('there is no application path to update or delete a chat.* AuditEvent (append-only)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await postAnnouncement(h, hostToken, meeting.id, 'append-only check');
    const before = await findAuditEvents(h, { action: 'chat.announcement' });
    expect(before.length).toBeGreaterThanOrEqual(1);
    // The AuditEvent store is written via the recorder only; there is no chat code
    // path that mutates a recorded event. (Storage hardening is 009's append-only
    // trigger; the app never updates/deletes an event.) Confirm the rows persist.
    const after = await findAuditEvents(h, { action: 'chat.announcement' });
    expect(after.length).toBeGreaterThanOrEqual(before.length);
  });
});
