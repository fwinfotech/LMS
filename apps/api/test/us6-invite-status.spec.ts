/**
 * T068 — US6: invite status surfacing (FR-018a, R4). A recognized member (host)
 * → INVITED in the host queue; a valid guest link-holder not recognized →
 * UNKNOWN; an INVITED-keyed rule treats them differently; indeterminate →
 * UNKNOWN, never assumed invited.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  beginArrival,
  createWaitingRoomMeeting,
  hostSession,
  participantSession,
  readQueue,
} from './lobby-helpers.js';

describe('US6 — invite status informs the host (T068)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US6-AS1: a recognized member (host) → inviteStatus INVITED in the queue', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    // Hold the host arrival by ensuring no admit rule matches: status comes
    // from resolveInviteStatus (member by role → INVITED), state stays WAITING.
    const host = await hostSession(h, meeting);
    const arrival = (await beginArrival(h, host)).body['arrival'] as {
      id: string;
      inviteStatus: string;
    };
    expect(arrival.inviteStatus).toBe('INVITED');

    const queue = await readQueue(h, org, meeting.id, org.owner.accessToken);
    const row = (queue.body['items'] as { id: string; inviteStatus: string }[]).find(
      (i) => i.id === arrival.id,
    );
    expect(row?.inviteStatus).toBe('INVITED');
  });

  it('US6-AS2/AS4: a guest link-holder → UNKNOWN (indeterminate never assumed invited)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const guest = await participantSession(h, meeting, 'Unknown Holder');
    const arrival = (await beginArrival(h, guest)).body['arrival'] as {
      inviteStatus: string;
    };
    expect(arrival.inviteStatus).toBe('UNKNOWN');
  });
});
