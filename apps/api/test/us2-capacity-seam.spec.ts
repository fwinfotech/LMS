/**
 * T028 (US2, SC-002/FR-012/FR-014): the 003 RoomCapacityPort + 004 MediaCapacityPort seam
 * fill (meetingId-keyed). With the meeting's org on a plan each port resolves meeting →
 * org → plan value through its UNCHANGED interface; with no plan each returns null (no
 * cap); plus an interface-unchanged assertion.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { putPlan } from './billing-helpers.js';
import {
  ROOM_CAPACITY_PORT,
  type RoomCapacityPort,
} from '../src/lobby/room-capacity.port.js';
import {
  MEDIA_CAPACITY_PORT,
  type MediaCapacityPort,
} from '../src/media/media-capacity.port.js';

async function seedMeeting(h: Harness, org: TestOrg): Promise<string> {
  const meeting = await h.prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      type: 'SCHEDULED',
      status: 'SCHEDULED',
      title: `Seeded ${randomUUID().slice(0, 8)}`,
      timezone: 'Asia/Kolkata',
      durationMinutes: 30,
      hostAccountId: org.owner.accountId,
      createdByAccountId: org.owner.accountId,
    },
  });
  return meeting.id;
}

describe('US2 — capacity seam (003 + 004) (T028)', () => {
  let h: Harness;
  let roomCapacity: RoomCapacityPort;
  let mediaCapacity: MediaCapacityPort;

  beforeAll(async () => {
    h = await createHarness();
    roomCapacity = h.app.get<RoomCapacityPort>(ROOM_CAPACITY_PORT);
    mediaCapacity = h.app.get<MediaCapacityPort>(MEDIA_CAPACITY_PORT);
  });

  afterAll(async () => {
    await h.close();
  });

  it('003 + 004 resolve meeting → org → plan capacity through the unchanged seams', async () => {
    const org = await createOrgWithOwner(h);
    await putPlan(h, org.orgId, org.owner.accessToken, 'therapy_pro'); // 50 / 50
    const meetingId = await seedMeeting(h, org);
    expect(await roomCapacity.capacityFor(meetingId)).toBe(50);
    expect(await mediaCapacity.capacityFor(meetingId)).toBe(50);
  });

  it('with NO plan configured each returns null (no cap — the documented default)', async () => {
    const org = await createOrgWithOwner(h);
    const meetingId = await seedMeeting(h, org);
    expect(await roomCapacity.capacityFor(meetingId)).toBeNull();
    expect(await mediaCapacity.capacityFor(meetingId)).toBeNull();
  });

  it('an unknown meeting → null (no cap, fail-open default)', async () => {
    expect(await roomCapacity.capacityFor(randomUUID())).toBeNull();
    expect(await mediaCapacity.capacityFor(randomUUID())).toBeNull();
  });

  it('the billing adapters satisfy the UNCHANGED port interfaces', () => {
    expect(typeof roomCapacity.capacityFor).toBe('function');
    expect(roomCapacity.capacityFor.length).toBe(1);
    expect(typeof mediaCapacity.capacityFor).toBe('function');
    expect(mediaCapacity.capacityFor.length).toBe(1);
  });
});
