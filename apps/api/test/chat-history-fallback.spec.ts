/**
 * T021 — CRITICAL PATH (audit/history split + fallback), SC-002, FR-002/FR-003.
 * With the realtime port a no-op (the default when SESSION_REALTIME_ENABLED is
 * false in tests), a POST /chat/messages still PERSISTS and GET /chat returns it
 * authoritatively (REST is the truth, the socket is a fast path). Re-reading does
 * not duplicate; a chat post does not alter the participant's media state (FR-003);
 * the history read is cursor-paged and stable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { connectedHost, getRoom } from './media-helpers.js';
import { getChatHistory, postRoomMessage } from './chat-helpers.js';

// No realtime override → the default no-op adapter (SESSION_REALTIME_ENABLED=false
// in the test env). The REST plane must be fully authoritative.
describe('Chat history fallback (T021, SC-002)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('persists + serves a message authoritatively with the realtime port a no-op', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const res = await postRoomMessage(h, hostToken, meeting.id, { body: 'rest-authoritative' });
    expect(res.status).toBe(201);

    const history = await getChatHistory(h, hostToken, meeting.id);
    expect(history.status).toBe(200);
    const messages = history.body['messages'] as Record<string, unknown>[];
    expect(messages.some((m) => m['body'] === 'rest-authoritative')).toBe(true);
  });

  it('re-reading history does not duplicate the message (reconcile-by-id)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const posted = await postRoomMessage(h, hostToken, meeting.id, { body: 'no-dupe' });
    const id = posted.body['id'] as string;

    const first = await getChatHistory(h, hostToken, meeting.id);
    const second = await getChatHistory(h, hostToken, meeting.id);
    const countIn = (res: typeof first): number =>
      (res.body['messages'] as Record<string, unknown>[]).filter((m) => m['id'] === id).length;
    expect(countIn(first)).toBe(1);
    expect(countIn(second)).toBe(1);
  });

  it('FR-003: a chat post does not alter the participant media state (independent of the media plane)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const roomBefore = await getRoom(h, hostToken, meeting.id);
    const rosterBefore = (roomBefore.body['roster'] as unknown[]).length;

    await postRoomMessage(h, hostToken, meeting.id, { body: 'no media change' });

    const roomAfter = await getRoom(h, hostToken, meeting.id);
    const rosterAfter = (roomAfter.body['roster'] as unknown[]).length;
    expect(rosterAfter).toBe(rosterBefore);
  });

  it('the history read is cursor-paged (?before=/?limit=) and stable', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    for (let i = 0; i < 5; i += 1) {
      await postRoomMessage(h, hostToken, meeting.id, { body: `page-msg-${i}` });
    }
    const firstPage = await getChatHistory(h, hostToken, meeting.id, { limit: 2 });
    expect(firstPage.status).toBe(200);
    const page1 = firstPage.body['messages'] as Record<string, unknown>[];
    expect(page1.length).toBeLessThanOrEqual(2);
    expect(firstPage.body['nextBefore']).not.toBeNull();

    const nextPage = await getChatHistory(h, hostToken, meeting.id, {
      limit: 2,
      before: firstPage.body['nextBefore'] as string,
    });
    expect(nextPage.status).toBe(200);
    const page2 = nextPage.body['messages'] as Record<string, unknown>[];
    // The second page does not repeat the first page's ids.
    const ids1 = new Set(page1.map((m) => m['id']));
    expect(page2.every((m) => !ids1.has(m['id']))).toBe(true);
  });
});
