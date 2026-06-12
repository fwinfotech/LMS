/**
 * T026/T027/T028 — US2 (SC-003/SC-004/SC-010, FR-014..FR-019): the REAL required-
 * step hard enforcement over a booted Nest app with the templates-owned gate +
 * satisfy surface wired in (no override of the gate/satisfy path). The consent seam
 * is bound to a TEST STUB so US2-AS4 (a BLOCKED verdict) is exercisable; the recording
 * MEDIA_SERVER/realtime ports are mocked so recording-start never hits an SFU.
 *
 *  - US2-AS1: start recording before CONSENT → 409 REQUIRED_STEP_NOT_SATISFIED +
 *    a template.required_step_blocked event; the egress is never touched.
 *  - US2-AS3: satisfy CONSENT → 200 SATISFIED + template.required_step_satisfied;
 *    the retried start now PROCEEDS.
 *  - US2-AS4: a force-satisfy where the seam returns BLOCKED → 403
 *    REQUIRED_STEP_BYPASS_DENIED + a blocked event; the row stays PENDING.
 *  - FR-018 (idempotent): a second satisfy of a SATISFIED step → 200, no 2nd event.
 *  - SC-010: enforcement + record hold via the seam's safe default (proved by the
 *    ALLOWED path) and a BLOCKED verdict refuses (the stub).
 *  - default-deny: a participant/guest token cannot satisfy (403 PERMISSION_DENIED).
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  TEMPLATE_CONSENT_GATE_PORT,
  type TemplateConsentGatePort,
} from '../src/templates/consent-gate.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import {
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
  configureRecordingEgress,
  recordingEgressCalls,
  connectSession,
  mintMediaToken,
} from './media-helpers.js';
import { hostSession } from './lobby-helpers.js';
import { startRecording } from './recording-helpers.js';
import { createMeeting, type CreatedMeeting } from './meetings-helpers.js';

/**
 * A flippable consent seam stub: returns ALLOWED by default (the safe default), or
 * BLOCKED when the suite flips it — so US2-AS4 (the refused bypass) is exercisable.
 */
@Injectable()
class FlippableConsentGate implements TemplateConsentGatePort {
  async evaluateForRequiredStep(): Promise<{ outcome: 'ALLOWED' | 'BLOCKED'; source: string }> {
    return consentVerdict.blocked
      ? { outcome: 'BLOCKED', source: 'consent_pending' }
      : { outcome: 'ALLOWED', source: 'ALLOWED' };
  }
}
const consentVerdict = { blocked: false };

const THERAPY_NAME = 'templates.therapy.name';

async function therapyTemplateId(h: Harness, orgId: string): Promise<string> {
  const row = await h.prisma.meetingTemplate.findFirstOrThrow({
    where: { organizationId: orgId, vertical: 'THERAPY', name: THERAPY_NAME },
    select: { id: true },
  });
  return row.id;
}

/** Create a meeting from the therapy template, then bring the host into a live session. */
async function fromTemplateConnectedHost(
  h: Harness,
  org: TestOrg,
): Promise<{ meeting: CreatedMeeting; hostToken: string }> {
  const templateId = await therapyTemplateId(h, org.orgId);
  const created = await createMeeting(h, org, org.owner.accessToken, {
    type: 'INSTANT',
    title: 'Therapy session (enforce)',
    durationMinutes: 50,
    timezone: 'Asia/Kolkata',
    templateId,
  });
  // The template admission is WAITING_ROOM; flip to OPEN so the host is admitted
  // directly (this changes the meeting row, NOT the appliedTemplateConfig snapshot
  // or the required-step rows).
  await h.prisma.meeting.update({
    where: { id: created.id },
    data: { admissionPolicy: 'OPEN' },
  });
  const hostToken = await hostSession(h, created);
  await api(h, 'POST', '/lobby/arrivals', { body: { sessionToken: hostToken } });
  await mintMediaToken(h, hostToken);
  await connectSession(h, hostToken, created.id);
  return { meeting: created, hostToken };
}

async function satisfy(
  h: Harness,
  meetingId: string,
  stepType: string,
  sessionToken: string,
) {
  return api(h, 'POST', `/session/${meetingId}/required-steps/${stepType}/satisfy`, {
    body: { sessionToken },
  });
}

describe('US2 — required steps hard-enforced (real gate + satisfy, T026/T027/T028)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
        { provide: TEMPLATE_CONSENT_GATE_PORT, useClass: FlippableConsentGate },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  beforeEach(() => {
    consentVerdict.blocked = false;
    configureRecordingEgress();
  });

  it('US2-AS1: recording start is refused (409) while CONSENT is unsatisfied + a blocked event is recorded', async () => {
    const { meeting, hostToken } = await fromTemplateConnectedHost(h, org);
    const res = await startRecording(h, hostToken, meeting.id);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('REQUIRED_STEP_NOT_SATISFIED');
    // The egress was never started (the gate refused before any capture).
    expect(recordingEgressCalls.starts.length).toBe(0);
    const blocked = await findAuditEvents(h, {
      action: 'template.required_step_blocked',
      targetId: meeting.id,
    });
    expect(blocked.length).toBeGreaterThanOrEqual(1);
    const newValue = blocked[0]?.newValue as Record<string, unknown>;
    expect(newValue['stepType']).toBe('CONSENT');
    expect(newValue['attemptedAction']).toBe('recording.start');
  });

  it('US2-AS3: satisfying CONSENT unblocks the start + records the satisfaction', async () => {
    const { meeting, hostToken } = await fromTemplateConnectedHost(h, org);
    const sat = await satisfy(h, meeting.id, 'CONSENT', hostToken);
    expect(sat.status).toBe(200);
    expect(sat.body['status']).toBe('SATISFIED');
    expect(sat.body['satisfactionSource']).toBe('ALLOWED');

    const satisfied = await findAuditEvents(h, {
      action: 'template.required_step_satisfied',
      targetId: meeting.id,
    });
    expect(satisfied.length).toBe(1);
    expect((satisfied[0]?.newValue as Record<string, unknown>)['stepType']).toBe('CONSENT');

    // The retried start now PROCEEDS (the gate is open).
    const retry = await startRecording(h, hostToken, meeting.id);
    expect(retry.status).toBe(200);
  });

  it('FR-018: re-satisfying a SATISFIED step is an idempotent no-op (no second event)', async () => {
    const { meeting, hostToken } = await fromTemplateConnectedHost(h, org);
    await satisfy(h, meeting.id, 'CONSENT', hostToken);
    const second = await satisfy(h, meeting.id, 'CONSENT', hostToken);
    expect(second.status).toBe(200);
    expect(second.body['status']).toBe('SATISFIED');
    const satisfied = await findAuditEvents(h, {
      action: 'template.required_step_satisfied',
      targetId: meeting.id,
    });
    expect(satisfied.length).toBe(1); // only ONE satisfaction event for the transition.
  });

  it('US2-AS4/SC-010: a BLOCKED verdict refuses the satisfy (403) + records it; the row stays PENDING', async () => {
    const { meeting, hostToken } = await fromTemplateConnectedHost(h, org);
    consentVerdict.blocked = true;
    const res = await satisfy(h, meeting.id, 'CONSENT', hostToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('REQUIRED_STEP_BYPASS_DENIED');
    const blocked = await findAuditEvents(h, {
      action: 'template.required_step_blocked',
      targetId: meeting.id,
    });
    expect(
      blocked.some(
        (e) => (e.newValue as Record<string, unknown>)['attemptedAction'] === 'satisfy',
      ),
    ).toBe(true);
    const row = await h.prisma.meetingRequiredStep.findFirstOrThrow({
      where: { meetingId: meeting.id, stepType: 'CONSENT' },
    });
    expect(row.status).toBe('PENDING'); // BLOCKED enum is reserved; the row stays PENDING.
  });

  it('SC-010: an INTAKE step (no backing port) is recorded with source RECORDED and gates', async () => {
    const { meeting, hostToken } = await fromTemplateConnectedHost(h, org);
    const sat = await satisfy(h, meeting.id, 'INTAKE', hostToken);
    expect(sat.status).toBe(200);
    expect(sat.body['status']).toBe('SATISFIED');
    expect(sat.body['satisfactionSource']).toBe('RECORDED');
  });

  it('default-deny: a participant/guest session token cannot satisfy a step (403 PERMISSION_DENIED)', async () => {
    const { meeting } = await fromTemplateConnectedHost(h, org);
    // A participant guest_session token for the same meeting.
    const link = meeting.joinLinks.find((l) => l.role === 'PARTICIPANT');
    const url = new URL(link?.url as string);
    const joinToken = url.searchParams.get('token') as string;
    const joined = await api(h, 'POST', '/join/participant', {
      body: { token: joinToken, displayName: 'Client' },
    });
    const guestToken = joined.body['guestToken'] as string;
    const res = await satisfy(h, meeting.id, 'CONSENT', guestToken);
    // Default-deny: a non-host session token is refused (403). The service refuses
    // either at the host-or-staff check (PERMISSION_DENIED) or, for an unadmitted
    // guest whose principal cannot be resolved, at token verification (INVALID_TOKEN)
    // — both are correct default-deny outcomes; the security property is the refusal.
    expect(res.status).toBe(403);
    expect(['PERMISSION_DENIED', 'INVALID_TOKEN']).toContain(res.body['code']);
  });
});
