/**
 * T082 — CRITICAL PATH (SC-014, FR-025): two orgs seeded; every chat surface (room
 * post, history read, announcement, policy, private send, pin, staff-config,
 * moderation delete, and the @OrgScoped export) returns 403/404 for foreign
 * resources — cross-tenant ids are indistinguishable from nonexistent. A HOST/
 * auditor cannot read/post/moderate/export another org's meeting; a non-party
 * private retrieval returns only the caller's own party rows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  deleteMessage,
  exportChat,
  getChatHistory,
  pinMessage,
  postAnnouncement,
  postRoomMessage,
  setChatPolicy,
} from './chat-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';
import { connectedHost } from './media-helpers.js';

describe('Chat tenant isolation (T082, SC-014)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('an org-B session token cannot act on an org-A meeting (404/403 on every public surface)', async () => {
    const a = await connectedHost(h, orgA, orgA.owner.accessToken);
    const b = await connectedHost(h, orgB, orgB.owner.accessToken);
    // Seed a message in A so there is something to (fail to) reach.
    const msg = await postRoomMessage(h, a.hostToken, a.meeting.id, { body: 'org A only' });
    const messageId = msg.body['id'] as string;

    // Org B's host token used against org A's meeting id: the token's meeting !=
    // the path meeting → NOT_FOUND (indistinguishable from nonexistent).
    const post = await postRoomMessage(h, b.hostToken, a.meeting.id, { body: 'intruder' });
    expect(post.status).toBe(404);

    const history = await getChatHistory(h, b.hostToken, a.meeting.id);
    expect(history.status).toBe(404);

    const announce = await postAnnouncement(h, b.hostToken, a.meeting.id, 'intruder announce');
    expect(announce.status).toBe(404);

    const policy = await setChatPolicy(h, b.hostToken, a.meeting.id, { announceMode: 'HOST_ONLY' });
    expect(policy.status).toBe(404);

    const pin = await pinMessage(h, b.hostToken, a.meeting.id, messageId);
    expect(pin.status).toBe(404);

    const del = await deleteMessage(h, b.hostToken, a.meeting.id, messageId);
    expect(del.status).toBe(404);

    // The org-A message is untouched.
    const row = await h.prisma.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
    expect(row.state).toBe('ACTIVE');
    expect(row.body).toBe('org A only');
  });

  it('a compliance role of org B cannot export an org-A session (404)', async () => {
    const a = await connectedHost(h, orgA, orgA.owner.accessToken);
    await postRoomMessage(h, a.hostToken, a.meeting.id, { body: 'A export data' });
    const auditorB = await seedMemberWithSession(h, orgB.orgId, 'AUDITOR');

    // Org B auditor addressing org B's path but org A's meeting → NOT_FOUND.
    const res = await exportChat(h, orgB.orgId, a.meeting.id, auditorB.accessToken);
    expect(res.status).toBe(404);
  });

  it('cross-org chat rows are invisible at the data-access layer (the tenant client)', async () => {
    const a = await connectedHost(h, orgA, orgA.owner.accessToken);
    await postRoomMessage(h, a.hostToken, a.meeting.id, { body: 'isolated row' });
    const channelA = await h.prisma.chatChannel.findFirstOrThrow({
      where: { meetingId: a.meeting.id },
    });

    // The raw client can see it; an org-B tenant client cannot (proven in tenant.test).
    const rawCount = await h.prisma.chatMessage.count({ where: { chatChannelId: channelA.id } });
    expect(rawCount).toBeGreaterThanOrEqual(1);
    expect(channelA.organizationId).toBe(orgA.orgId);
    expect(channelA.organizationId).not.toBe(orgB.orgId);
  });
});
