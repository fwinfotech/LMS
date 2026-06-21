/**
 * T073 — (SC-015, FR-027): the niche-default seam. Record-by-default / playback
 * audience / retention default / consent-notice content come from the
 * RecordingTemplatePolicyPort (safe defaults when none); the underlying model is
 * identical across verticals (relabel = i18n only); even a recordByDefault:true
 * template still surfaces the indicator + consent flow (no silent capture); the
 * per-vertical retention default flows into retentionDueAt.
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  RECORDING_TEMPLATE_POLICY_PORT,
  type RecordingTemplatePolicy,
  type RecordingTemplatePolicyPort,
} from '../src/recording/recording-template-policy.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  configureRecordingEgress,
  connectedHost,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import { getRecordingState, startRecording, stopRecording } from './recording-helpers.js';

/** A template stub: record-by-default ON, a therapy vertical, a custom consent key. */
@Injectable()
class TherapyTemplatePolicy implements RecordingTemplatePolicyPort {
  async policyFor(meetingId: string): Promise<RecordingTemplatePolicy> {
    void meetingId;
    return {
      recordByDefault: true,
      playbackAudience: ['HOST', 'ADMIN'],
      retentionDefaultDays: 7,
      consentNoticeKey: 'session.recording.consent.therapy',
      vertical: 'therapy',
    };
  }
}

describe('recording template seam (T073, SC-015)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
        { provide: RECORDING_TEMPLATE_POLICY_PORT, useClass: TherapyTemplatePolicy },
      ],
    );
    org = await createOrgWithOwner(h);
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('the niche consentNoticeKey is surfaced from the template (relabel = i18n only)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const state = await getRecordingState(h, host.hostToken, host.meeting.id);
    expect(state.body['consentNoticeKey']).toBe('session.recording.consent.therapy');
  });

  it('even a recordByDefault:true template still surfaces the indicator + consent flow (no silent capture)', async () => {
    realtime.recordingStates.length = 0;
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    expect(start.status).toBe(200);
    // The indicator is broadcast (the template default does not bypass the indicator).
    expect(realtime.recordingStates.some((s) => s.delta.recordingActive)).toBe(true);
    // The snapshot config recorded the template (audit/explainability).
    const recording = await h.prisma.vmRecording.findFirstOrThrow({
      where: { id: start.body['id'] as string },
    });
    const config = recording.appliedTemplateConfig as Record<string, unknown>;
    expect(config['recordByDefault']).toBe(true);
    expect(config['consentNoticeKey']).toBe('session.recording.consent.therapy');
    await stopRecording(h, host.hostToken, host.meeting.id);
  });

  it('the per-vertical retention default flows into retentionDueAt when the meeting ends', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    // End the session so retention applies; the default adapter uses the therapy
    // window (7 days) from the env per-vertical map for the 'therapy' vertical.
    await h.prisma.mediaSession.update({
      where: { id: session.id },
      data: { endedAt: new Date() },
    });
    const { RecordingService } = await import('../src/recording/recording.service.js');
    await h.app
      .get(RecordingService)
      .resolveOnSessionEnd({ mediaSessionId: session.id, reason: 'SESSION_ENDED' });
    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(recording.retentionDueAt).not.toBeNull();
    // 7-day therapy window from the per-vertical default (RECORDING_RETENTION_DEFAULT_BY_VERTICAL).
    const ended = (await h.prisma.mediaSession.findFirstOrThrow({ where: { id: session.id } }))
      .endedAt as Date;
    const expectedMin = ended.getTime() + 6 * 24 * 60 * 60 * 1000;
    const expectedMax = ended.getTime() + 8 * 24 * 60 * 60 * 1000;
    expect(recording.retentionDueAt!.getTime()).toBeGreaterThan(expectedMin);
    expect(recording.retentionDueAt!.getTime()).toBeLessThan(expectedMax);
  });
});
