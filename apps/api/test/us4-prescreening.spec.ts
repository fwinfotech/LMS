/**
 * T079 — US4: assistant pre-screening (FR-019b, FR-024). A granted assistant
 * can read + admit/deny (recorded lobby.prescreen_action attributing the
 * assistant); an ungranted assistant is refused every queue action (403
 * PRESCREEN_NOT_GRANTED, recorded lobby.action_denied); the assistant view
 * omits intakeSummary over HTTP (field-level access control); an assistant flag
 * surfaces in the host's view.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INTAKE_SUMMARY_PORT } from '../src/lobby/intake-summary.port.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  seedMemberWithSession,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  FixedIntakeSummaryAdapter,
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  participantSession,
  readQueue,
} from './lobby-helpers.js';

describe('US4 — assistant pre-screening (T079)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    // Bind a real intake summary so the host/assistant projection difference is
    // observable over HTTP (SC-007).
    h = await createHarness(
      [],
      [{ provide: INTAKE_SUMMARY_PORT, useClass: FixedIntakeSummaryAdapter }],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  async function grantAssistant(meetingId: string, assistantAccountId: string) {
    const res = await api(
      h,
      'POST',
      `${arrivalsBase(org, meetingId)}/prescreening-grants`,
      { token: org.owner.accessToken, body: { assistantAccountId } },
    );
    if (res.status !== 201) {
      throw new Error(`grant failed: ${res.status} ${JSON.stringify(res.body)}`);
    }
  }

  it('US4-AS2: an UNGRANTED assistant is refused every queue action (403 + recorded)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    const session = await participantSession(h, meeting, 'Held One');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    // Read the queue → 403 PRESCREEN_NOT_GRANTED.
    const queue = await readQueue(h, org, meeting.id, assistant.accessToken);
    expect(queue.status).toBe(403);
    expect(queue.body['code']).toBe('PRESCREEN_NOT_GRANTED');

    // Admit → 403 PRESCREEN_NOT_GRANTED, recorded.
    const admit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/admit`,
      { token: assistant.accessToken },
    );
    expect(admit.status).toBe(403);
    expect(admit.body['code']).toBe('PRESCREEN_NOT_GRANTED');

    const denied = await findAuditEvents(h, {
      action: 'lobby.action_denied',
      actorAccountId: assistant.accountId,
    });
    expect(denied.length).toBeGreaterThan(0);
  });

  it('US4-AS1/AS3: a granted assistant can act (attributed) and their view omits intakeSummary', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    await grantAssistant(meeting.id, assistant.accountId);

    const session = await participantSession(h, meeting, 'Screened Client');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    // The assistant queue read omits intakeSummary (field-level access control).
    const assistantQueue = await readQueue(h, org, meeting.id, assistant.accessToken);
    expect(assistantQueue.status).toBe(200);
    const aRow = (assistantQueue.body['items'] as Record<string, unknown>[]).find(
      (i) => i['id'] === arrivalId.id,
    );
    expect(aRow).toBeDefined();
    expect('intakeSummary' in (aRow as object)).toBe(false);
    expect(aRow?.['intakeSummaryRedacted']).toBe(true);

    // The host queue DOES include the intake summary.
    const hostQueue = await readQueue(h, org, meeting.id, org.owner.accessToken);
    const hRow = (hostQueue.body['items'] as Record<string, unknown>[]).find(
      (i) => i['id'] === arrivalId.id,
    );
    expect(hRow?.['intakeSummary']).not.toBeNull();

    // The granted assistant admits → recorded prescreen_action attributing them.
    const admit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/admit`,
      { token: assistant.accessToken },
    );
    expect(admit.status).toBe(200);
    const action = await findAuditEvents(h, {
      action: 'lobby.prescreen_action',
      targetId: arrivalId.id,
    });
    expect(action.length).toBeGreaterThan(0);
    expect(action[0]?.actorAccountId).toBe(assistant.accountId);
  });

  it('US4-AS5: an assistant flag surfaces in the host ArrivalViewDto.flags', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    await grantAssistant(meeting.id, assistant.accountId);
    const session = await participantSession(h, meeting, 'Flagged Client');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    const flag = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/flag`,
      { token: assistant.accessToken, body: { note: 'Says wrong time' } },
    );
    expect(flag.status).toBe(201);

    const hostQueue = await readQueue(h, org, meeting.id, org.owner.accessToken);
    const hRow = (hostQueue.body['items'] as Record<string, unknown>[]).find(
      (i) => i['id'] === arrivalId.id,
    );
    const flags = hRow?.['flags'] as { note: string }[];
    expect(flags.some((f) => f.note === 'Says wrong time')).toBe(true);
  });
});
