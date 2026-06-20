import { createHash } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import type { ConferencingProviderPort, ProviderMeeting, ProviderRecording } from '../domain/ports';

/**
 * 043 — the shipped DEFAULT conferencing adapter: a deterministic, network-free stub bound to the
 * `CONFERENCING_PROVIDER` port (mirrors 028's StubCredentialVerifier/FetchOutboundHttp pattern). It
 * derives stable coordinates from the session id so tests are reproducible and never touch the network.
 * A real Zoom/Meet/BBB/self-hosted adapter slots behind the same port (deferred — provider SDKs are
 * unavailable at build time).
 */
@Injectable()
export class HostedConferencingAdapter implements ConferencingProviderPort {
  readonly key = 'hosted';

  async createMeeting(input: {
    tenantId: string;
    sessionId: string;
    title: string;
    startAt: Date;
    durationMinutes: number;
    recordingEnabled: boolean;
  }): Promise<ProviderMeeting> {
    const meetingId = `hosted-${digest(input.sessionId)}`;
    return {
      providerMeetingId: meetingId,
      joinUrl: `https://meet.hosted.lumen.local/j/${meetingId}`,
      // The host coordinate is distinct and carries a host-only token — never shown to a learner (INV-3).
      hostUrl: `https://meet.hosted.lumen.local/host/${meetingId}?k=${digest(`${input.sessionId}:host`)}`,
    };
  }

  async updateMeeting(): Promise<void> {
    // The stub holds no server-side meeting state; coordinates are derived, so an update is a no-op.
  }

  async endMeeting(): Promise<void> {
    // No-op for the stub.
  }

  async getRecording(): Promise<ProviderRecording | null> {
    // The stub produces no recording on its own; recordings arrive via the recording_ready signal.
    return null;
  }
}

const digest = (input: string): string =>
  createHash('sha256').update(input).digest('hex').slice(0, 24);
