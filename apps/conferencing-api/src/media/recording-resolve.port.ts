import { Injectable } from '@nestjs/common';

/**
 * The recording-resolve seam (the seam 004 reserved for feature 008's
 * server-authoritative resolve-on-disconnect/session-end, IP-6). When a
 * MediaSession is reconciled to ended / a host is resolved as dropped while a
 * recording is active, the 004 reconcile path invokes this port so the recording is
 * finalized/stopped server-side (no phantom indicator). The default
 * {@link NoopRecordingResolveAdapter} is a no-op (no recording feature present);
 * feature 008's RecordingModule binds the REAL adapter (delegating to
 * RecordingService.resolveOnSessionEnd) via a forwardRef so MediaModule's reconcile
 * sweeper invokes it without a hard MediaModule→RecordingModule dependency.
 */
export interface RecordingResolvePort {
  resolveOnSessionEnd(input: {
    mediaSessionId: string;
    reason: 'HOST_DISCONNECT' | 'SESSION_ENDED';
  }): Promise<void>;
}

export const RECORDING_RESOLVE_PORT = Symbol('RECORDING_RESOLVE_PORT');

/** Safe default: a no-op (no recording feature, or recording not applicable). */
@Injectable()
export class NoopRecordingResolveAdapter implements RecordingResolvePort {
  async resolveOnSessionEnd(input: {
    mediaSessionId: string;
    reason: 'HOST_DISCONNECT' | 'SESSION_ENDED';
  }): Promise<void> {
    void input;
  }
}
