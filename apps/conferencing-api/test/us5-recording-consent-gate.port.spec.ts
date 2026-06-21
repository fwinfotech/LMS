/**
 * T052 — CRITICAL PATH (SC-009, US5-AS1/AS4/AS5): with the REAL RecordingConsentGateAdapter
 * bound (default, no DI stub) — a CONNECTED participant who has NOT accepted the required
 * recording-consent policy blocks recording-start (403 CONSENT_NOT_SATISFIED, 008's events
 * recorded, no capture/egress); once accepted, start proceeds; a no-policy meeting still
 * records (the safe default). 008's interface + invariants are unchanged.
 *
 * Note: the JOIN gate (004 seam) and this recording gate both consult the same evaluator. To
 * isolate the recording adapter's "connected-but-unaccepted ⇒ BLOCKED" verdict (the
 * withdrawal/in-session scenario), a connected participant media row is seeded directly so the
 * adapter sees a connected non-host subject with no outstanding acceptance.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createConsentPolicy } from './consent-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  configureRecordingEgress,
  connectedHost,
  recordingEgressCalls,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import { getRecordingState, startRecording, stopRecording } from './recording-helpers.js';

describe('US5 — recording consent gate (REAL adapter) (T052, SC-009)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
        // NOTE: no CONSENT_GATE_PORT override — the REAL 012 adapter is bound by default.
      ],
    );
    org = await createOrgWithOwner(h);
  });

  beforeEach(() => {
    configureRecordingEgress();
    realtime.recordingStates.length = 0;
  });

  afterAll(async () => {
    await h.close();
  });

  /** Link a meeting to a recording-consent policy (requiredSteps signal) + seed an
   * unaccepted connected participant directly (so the recording adapter sees a connected
   * non-host subject with no acceptance — the in-session/withdrawal scenario). */
  async function gateMeetingWithUnconsentedParticipant(consentKey: string) {
    const host = await connectedHost(h, org, org.owner.accessToken);
    await h.prisma.meeting.update({
      where: { id: host.meeting.id },
      data: {
        requiredSteps: ['CONSENT'],
        appliedTemplateConfig: {
          recording: { consentNoticeKey: consentKey },
          vertical: 'THERAPY',
        },
      },
    });
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    await h.prisma.participantMediaState.create({
      data: {
        organizationId: org.orgId,
        mediaSessionId: session.id,
        resolvedIdentityKey: 'guest:unconsented-rec',
        guestIdentityId: null,
        displayName: 'Unconsented Client',
        participantRole: 'PARTICIPANT',
        connectionState: 'CONNECTED',
      },
    });
    return { host, session };
  }

  it('a connected unaccepted participant blocks recording-start (no capture/egress)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'rec.gate',
      audienceRole: 'PARTICIPANT',
    });
    const { host, session } = await gateMeetingWithUnconsentedParticipant('rec.gate');

    const res = await startRecording(h, host.hostToken, host.meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('CONSENT_NOT_SATISFIED');

    const fresh = await h.prisma.mediaSession.findFirstOrThrow({ where: { id: session.id } });
    expect(fresh.recordingActive).toBe(false);
    expect(fresh.activeRecordingId).toBeNull();
    expect(recordingEgressCalls.starts.length).toBe(0);

    const blocked = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.consent_decision',
      targetId: session.id,
    });
    expect(
      blocked.some((e) => (e.newValue as Record<string, unknown>)['outcome'] === 'BLOCKED'),
    ).toBe(true);

    // 008 invariant: the niche consentNoticeKey still surfaces (the consent prompt holds).
    const state = await getRecordingState(h, host.hostToken, host.meeting.id);
    expect(typeof state.body['consentNoticeKey']).toBe('string');
  });

  it('once the participant accepts, recording-start proceeds (ALLOWED)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'rec.ok',
      audienceRole: 'PARTICIPANT',
    });
    const versionId = (created.body['versions'] as { id: string }[])[0]!.id;
    const policyId = created.body['id'] as string;
    const { host } = await gateMeetingWithUnconsentedParticipant('rec.ok');

    // The seeded participant accepts (seed an ACCEPT record for that subject).
    await h.prisma.vmConsentRecord.create({
      data: {
        organizationId: org.orgId,
        policyId,
        policyVersionId: versionId,
        decision: 'ACCEPT',
        subjectType: 'GUEST',
        subjectGuestId: 'unconsented-rec',
        subjectKey: 'guest:unconsented-rec',
        actorType: 'GUEST',
        actorGuestId: 'unconsented-rec',
        meetingId: host.meeting.id,
        correlationId: 'rec-accept',
      },
    });

    const res = await startRecording(h, host.hostToken, host.meeting.id);
    expect(res.status).toBe(200);
    await stopRecording(h, host.hostToken, host.meeting.id);
  });

  it('a no-policy meeting still records (safe default, US5-AS4)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const res = await startRecording(h, host.hostToken, host.meeting.id);
    expect(res.status).toBe(200);
    await stopRecording(h, host.hostToken, host.meeting.id);
  });
});
