import { Injectable } from '@nestjs/common';

/**
 * T017 — the recording + consent seam (FR-031, C3; owned by 008 recording + 012
 * consent). Whether an active share is captured by a recording, and any consent
 * that requires, is owned by those features. The default
 * {@link NoRecordingShareAdapter} reports *no recording active* and *sharing not
 * gated on recording consent* (the safe default — the spec's explicit boundary:
 * this feature never captures/stores shared content and never blocks sharing on
 * recording-consent grounds itself; it reuses the 004 room DTO's reserved
 * `recordingActive` seam). Documented, not implemented — REPLACED, not rebuilt,
 * when 008/012 land.
 */

export interface ShareRecordingState {
  readonly recordingActive: boolean;
  readonly sharingGatedOnConsent: boolean;
}

export interface ShareRecordingPort {
  recordingStateFor(meetingId: string): Promise<ShareRecordingState>;
}

export const SHARE_RECORDING_PORT = Symbol('SHARE_RECORDING_PORT');

/** Safe default: never recording, never gating a share on consent grounds. */
@Injectable()
export class NoRecordingShareAdapter implements ShareRecordingPort {
  async recordingStateFor(meetingId: string): Promise<ShareRecordingState> {
    void meetingId;
    return { recordingActive: false, sharingGatedOnConsent: false };
  }
}
