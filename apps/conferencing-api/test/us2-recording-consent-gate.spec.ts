/**
 * T032 — CRITICAL PATH (SC-002, FR-006/FR-007/FR-008): the consent gate before
 * capture. A not-satisfied gate blocks the start (no capture, no egress, no
 * indicator) + records consent_decision(BLOCKED) + start_denied; the safe default
 * ALLOWED proceeds; the niche consentNoticeKey is surfaced; every gate outcome is
 * recorded; the gate's HOLD verdict is honored (not overridden).
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import type { ConsentGateDecision, ConsentGatePort } from '../src/recording/consent-gate.port.js';
import { CONSENT_GATE_PORT } from '../src/recording/consent-gate.port.js';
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

/** A test consent gate whose verdict is set per-test via a module-level knob. */
const consentKnob: { outcome: 'ALLOWED' | 'BLOCKED' | 'HOLD' } = { outcome: 'ALLOWED' };

@Injectable()
class StubConsentGate implements ConsentGatePort {
  async evaluateForStart(input: {
    meetingId: string;
    hostIdentity: string;
    consentNoticeKey?: string | null;
  }): Promise<ConsentGateDecision> {
    return {
      outcome: consentKnob.outcome,
      consentNoticeKey: input.consentNoticeKey ?? 'session.recording.consent.generic',
    };
  }
}

describe('US2 — consent gate before capture (T032, SC-002)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
        { provide: CONSENT_GATE_PORT, useClass: StubConsentGate },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  beforeEach(() => {
    consentKnob.outcome = 'ALLOWED';
    configureRecordingEgress();
    realtime.recordingStates.length = 0;
  });

  afterAll(async () => {
    await h.close();
  });

  it('a not-satisfied (BLOCKED) gate → 403 CONSENT_NOT_SATISFIED, no capture, recorded', async () => {
    consentKnob.outcome = 'BLOCKED';
    const host = await connectedHost(h, org, org.owner.accessToken);

    const res = await startRecording(h, host.hostToken, host.meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('CONSENT_NOT_SATISFIED');

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    // No ACTIVE recording, no egress, no indicator broadcast (recordingActive stays false).
    expect(session.recordingActive).toBe(false);
    expect(session.activeRecordingId).toBeNull();
    const active = await h.prisma.vmRecording.count({
      where: { mediaSessionId: session.id, status: 'ACTIVE' },
    });
    expect(active).toBe(0);
    expect(recordingEgressCalls.starts.length).toBe(0);
    expect(realtime.recordingStates.filter((s) => s.delta.recordingActive).length).toBe(0);

    // consent_decision(BLOCKED) + start_denied recorded.
    const consent = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.consent_decision',
      targetId: session.id,
    });
    expect(
      consent.some((e) => (e.newValue as Record<string, unknown>)['outcome'] === 'BLOCKED'),
    ).toBe(true);
    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.start_denied',
      targetId: session.id,
    });
    expect(denied.length).toBeGreaterThan(0);
  });

  it('the safe default / ALLOWED gate proceeds and records the ALLOWED outcome', async () => {
    consentKnob.outcome = 'ALLOWED';
    const host = await connectedHost(h, org, org.owner.accessToken);
    const res = await startRecording(h, host.hostToken, host.meeting.id);
    expect(res.status).toBe(200);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const consent = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.consent_decision',
      targetId: session.id,
    });
    expect(
      consent.some((e) => (e.newValue as Record<string, unknown>)['outcome'] === 'ALLOWED'),
    ).toBe(true);
    await stopRecording(h, host.hostToken, host.meeting.id);
  });

  it('the niche consentNoticeKey is surfaced via GET …/recording (the consent prompt)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const state = await getRecordingState(h, host.hostToken, host.meeting.id);
    expect(state.body['consentNoticeKey']).toBe('session.recording.consent.generic');
  });

  it('a HOLD verdict is honored (not overridden) — start does not proceed to ACTIVE', async () => {
    consentKnob.outcome = 'HOLD';
    const host = await connectedHost(h, org, org.owner.accessToken);
    const res = await startRecording(h, host.hostToken, host.meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('CONSENT_NOT_SATISFIED');
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    expect(session.recordingActive).toBe(false);
    const consent = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.consent_decision',
      targetId: session.id,
    });
    expect(consent.some((e) => (e.newValue as Record<string, unknown>)['outcome'] === 'HOLD')).toBe(
      true,
    );
  });
});
