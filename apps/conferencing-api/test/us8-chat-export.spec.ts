/**
 * T061 — US8 (CRITICAL PATH, SC-011, FR-022/FR-023): a compliance member (Owner/
 * Admin/Auditor, holding chat:export) exports a session's chat → 200 listing each
 * message's author/createdAt/scope/recipients; tombstoned shown as deleted with
 * metadata; PRIVATE bodies + parties included for the compliance role only; the
 * export recorded chat.exported; a member WITHOUT chat:export → 403 PERMISSION_DENIED
 * recorded by the guard's access.denied event (no chat-specific denial); a
 * cross-org export → 404.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  deleteMessage,
  exportChat,
  makeAssistant,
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

describe('US8 chat export (T061, SC-011)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  async function seedSessionWithMessages(): Promise<{ meetingId: string; tombstonedId: string }> {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const assistant = await joinParticipant(h, meeting, 'Assistant');
    await makeAssistant(h, meeting, assistant.participantId);
    await setChatPolicy(h, hostToken, meeting.id, { allowHostParticipantPrivate: true });

    await postRoomMessage(h, hostToken, meeting.id, { body: 'room hello' });
    await postAnnouncement(h, hostToken, meeting.id, 'announcement hello');
    await postPrivate(h, hostToken, meeting.id, [assistant.participantId], {
      body: 'private hello',
    });
    const doomed = await postRoomMessage(h, hostToken, meeting.id, { body: 'to be deleted' });
    const tombstonedId = doomed.body['id'] as string;
    await deleteMessage(h, hostToken, meeting.id, tombstonedId);
    return { meetingId: meeting.id, tombstonedId };
  }

  it('US8-AS1/AS2/AS5: a compliance member exports the full artifact incl. tombstoned + private bodies', async () => {
    const { meetingId, tombstonedId } = await seedSessionWithMessages();
    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');

    const res = await exportChat(h, org.orgId, meetingId, auditor.accessToken);
    expect(res.status).toBe(200);
    expect(res.body['meetingId']).toBe(meetingId);
    expect(typeof res.body['messageCount']).toBe('number');
    const messages = res.body['messages'] as Record<string, unknown>[];
    expect(messages.length).toBeGreaterThanOrEqual(4);

    // Each message carries author/createdAt/scope.
    for (const m of messages) {
      expect(m['author']).toBeDefined();
      expect(typeof m['createdAt']).toBe('string');
      expect(['ROOM', 'ANNOUNCEMENT', 'PRIVATE']).toContain(m['scope']);
    }

    // The PRIVATE message includes its body + parties for the compliance role.
    const priv = messages.find((m) => m['scope'] === 'PRIVATE');
    expect(priv).toBeDefined();
    expect(priv!['body']).toBe('private hello');
    expect((priv!['recipients'] as unknown[]).length).toBeGreaterThanOrEqual(2);

    // The tombstoned message is shown as deleted with metadata (no body).
    const tomb = messages.find((m) => m['id'] === tombstonedId);
    expect(tomb).toBeDefined();
    expect(tomb!['state']).toBe('TOMBSTONED');
    expect(tomb!['body']).toBeNull();
    expect(tomb!['deletion']).toBeDefined();
  });

  it('US8-AS3: the export is recorded chat.exported (who/session/scope)', async () => {
    const { meetingId } = await seedSessionWithMessages();
    const admin = await seedMemberWithSession(h, org.orgId, 'ADMIN', { mfaEnabled: true });
    const res = await exportChat(h, org.orgId, meetingId, admin.accessToken);
    expect(res.status).toBe(200);
    const audited = await findAuditEvents(h, { action: 'chat.exported', targetId: meetingId });
    expect(audited.length).toBeGreaterThanOrEqual(1);
    expect(audited[0]!.actorType).toBe('ACCOUNT');
  });

  it('US8-AS4: a member WITHOUT chat:export → 403 PERMISSION_DENIED + access.denied recorded', async () => {
    const { meetingId } = await seedSessionWithMessages();
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');

    const res = await exportChat(h, org.orgId, meetingId, participant.accessToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');

    // The guard's standard access.denied event records the attempted permission.
    const denied = await findAuditEvents(h, {
      action: 'access.denied',
      actorAccountId: participant.accountId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
    // No chat-specific export_denied action exists.
    const chatDenied = await findAuditEvents(h, {
      action: 'chat.exported',
      actorAccountId: participant.accountId,
    });
    expect(chatDenied.length).toBe(0);
  });

  it("US8-AS6: a compliance role of org A exporting org B's session → 404 (tenant isolation)", async () => {
    const { meetingId } = await seedSessionWithMessages();
    const otherOrg = await createOrgWithOwner(h);
    const otherAuditor = await seedMemberWithSession(h, otherOrg.orgId, 'AUDITOR');
    const res = await exportChat(h, otherOrg.orgId, meetingId, otherAuditor.accessToken);
    expect(res.status).toBe(404);
  });
});
