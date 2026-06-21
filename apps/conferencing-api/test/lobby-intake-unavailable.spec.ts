/**
 * T098 — SC-012: the intake-summary seam degrades gracefully. With the default
 * NullIntakeSummaryAdapter the host ArrivalViewDto still carries claimed
 * name/reason/invite-status/timestamps and the row renders; the absence of a
 * reason or summary never blocks admission (FR-027). With a test adapter
 * returning a summary, it appears for the host but not the assistant (R11).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { INTAKE_SUMMARY_PORT } from '../src/lobby/intake-summary.port.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';
import {
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  FixedIntakeSummaryAdapter,
  participantSession,
  readQueue,
} from './lobby-helpers.js';

describe('Lobby intake unavailable — default null adapter (T098)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness(); // default NullIntakeSummaryAdapter
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('host row renders with name/reason/invite/timestamps and intakeSummary null; admit not blocked', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'No Intake');
    // No reasonForVisit either — neither blocks.
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    const queue = await readQueue(h, org, meeting.id, org.owner.accessToken);
    const row = (queue.body['items'] as Record<string, unknown>[]).find(
      (i) => i['id'] === arrivalId.id,
    );
    expect(row?.['claimedDisplayName']).toBe('No Intake');
    expect(row?.['reasonForVisit']).toBeNull();
    expect(row?.['inviteStatus']).toBe('UNKNOWN');
    expect(row?.['arrivedAt']).toBeDefined();
    expect(row?.['intakeSummary']).toBeNull();

    const admit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/admit`,
      { token: org.owner.accessToken },
    );
    expect(admit.status).toBe(200);
  });
});

describe('Lobby intake available — fixed adapter (T098, R11 cross-check)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness(
      [],
      [{ provide: INTAKE_SUMMARY_PORT, useClass: FixedIntakeSummaryAdapter }],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the summary appears for the host but NOT for the assistant', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/prescreening-grants`, {
      token: org.owner.accessToken,
      body: { assistantAccountId: assistant.accountId },
    });
    const session = await participantSession(h, meeting, 'With Intake');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    const hostQueue = await readQueue(h, org, meeting.id, org.owner.accessToken);
    const hRow = (hostQueue.body['items'] as Record<string, unknown>[]).find(
      (i) => i['id'] === arrivalId.id,
    );
    expect(hRow?.['intakeSummary']).not.toBeNull();

    const assistantQueue = await readQueue(h, org, meeting.id, assistant.accessToken);
    const aRow = (assistantQueue.body['items'] as Record<string, unknown>[]).find(
      (i) => i['id'] === arrivalId.id,
    );
    expect('intakeSummary' in (aRow as object)).toBe(false);
    expect(aRow?.['intakeSummaryRedacted']).toBe(true);
  });
});
