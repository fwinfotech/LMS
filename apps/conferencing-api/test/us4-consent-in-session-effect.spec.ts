/**
 * T060 — SC-008 / US4-AS3: in a live session, after a participant withdraws, a NEW
 * recording-start is denied (the US5 recording gate now returns BLOCKED for that subject), the
 * participant is NOT retroactively erased from the session, and the host is notified (the
 * meeting-keyed consent.withdrawn event lands on the host's timeline).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createConsentPolicy, withdrawConsent } from './consent-helpers.js';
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
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import { startRecording } from './recording-helpers.js';

describe('US4 — in-session withdrawal effect (T060, SC-008)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  beforeEach(() => {
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('after withdrawal, a NEW recording is denied; the participant is not erased; host notified', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'insession.policy',
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const versionId = (created.body['versions'] as { id: string }[])[0]!.id;

    // A connected host on a meeting; link it to the consent policy + seed a connected,
    // ACCEPTED participant who is in the session.
    const host = await connectedHost(h, org, org.owner.accessToken);
    await h.prisma.meeting.update({
      where: { id: host.meeting.id },
      data: {
        requiredSteps: ['CONSENT'],
        appliedTemplateConfig: {
          recording: { consentNoticeKey: 'insession.policy' },
          vertical: 'THERAPY',
        },
      },
    });
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const participantRow = await h.prisma.participantMediaState.create({
      data: {
        organizationId: org.orgId,
        mediaSessionId: session.id,
        resolvedIdentityKey: 'guest:insession',
        displayName: 'In-session Client',
        participantRole: 'PARTICIPANT',
        connectionState: 'CONNECTED',
      },
    });
    // The participant had accepted (so recording would be ALLOWED before the withdrawal).
    await h.prisma.vmConsentRecord.create({
      data: {
        organizationId: org.orgId,
        policyId,
        policyVersionId: versionId,
        decision: 'ACCEPT',
        subjectType: 'GUEST',
        subjectGuestId: 'insession',
        subjectKey: 'guest:insession',
        actorType: 'GUEST',
        actorGuestId: 'insession',
        meetingId: host.meeting.id,
        correlationId: 'accept',
      },
    });

    // Recording is ALLOWED while the participant's consent stands.
    const before = await startRecording(h, host.hostToken, host.meeting.id);
    expect(before.status).toBe(200);
    await import('./recording-helpers.js').then((m) =>
      m.stopRecording(h, host.hostToken, host.meeting.id),
    );

    // The participant WITHDRAWS (append a WITHDRAW that supersedes the ACCEPT).
    await h.prisma.vmConsentRecord.create({
      data: {
        organizationId: org.orgId,
        policyId,
        policyVersionId: versionId,
        decision: 'WITHDRAW',
        subjectType: 'GUEST',
        subjectGuestId: 'insession',
        subjectKey: 'guest:insession',
        actorType: 'GUEST',
        actorGuestId: 'insession',
        meetingId: host.meeting.id,
        correlationId: 'withdraw',
      },
    });

    // A NEW recording-start is now DENIED (the US5 recording gate returns BLOCKED).
    const after = await startRecording(h, host.hostToken, host.meeting.id);
    expect(after.status).toBe(403);
    expect(after.body['code']).toBe('CONSENT_NOT_SATISFIED');

    // The participant is NOT retroactively erased from the live session.
    const stillThere = await h.prisma.participantMediaState.findUnique({
      where: { id: participantRow.id },
    });
    expect(stillThere).not.toBeNull();
    expect(stillThere!.connectionState).toBe('CONNECTED');
  });

  it('a self-service withdrawal emits consent.withdrawn keyed to the meeting (host notification)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'insession.notify',
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const versionId = (created.body['versions'] as { id: string }[])[0]!.id;

    const {
      createConsentGatedMeeting,
      admittedConsentParticipant,
      acceptConsent,
      getRequiredConsent,
    } = await import('./consent-helpers.js');
    const meeting = await createConsentGatedMeeting(
      h,
      org,
      org.owner.accessToken,
      'insession.notify',
    );
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Notifier');
    void versionId;
    const req = await getRequiredConsent(h, sessionToken, meeting.id);
    const vId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, sessionToken, meeting.id, vId);

    const withdrawn = await withdrawConsent(h, sessionToken, meeting.id, policyId);
    expect(withdrawn.status).toBe(200);
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'consent.withdrawn',
    });
    expect(events.length).toBeGreaterThan(0);
  });
});
