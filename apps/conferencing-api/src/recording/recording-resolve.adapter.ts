import { Injectable } from '@nestjs/common';

import type { RecordingResolvePort } from '../media/recording-resolve.port.js';
import { RecordingService } from './recording.service.js';

/**
 * T060 — the REAL RecordingResolvePort adapter (feature 008). Delegates the
 * 004 reconcile path's resolve-on-session-end to RecordingService.resolveOnSessionEnd
 * (the shared finalize primitive — finalize/stop the active recording
 * server-authoritatively, clear the indicator, backfill retention). Bound into
 * MediaModule via a forwardRef so the reconcile sweeper invokes the real resolve
 * without a hard module cycle.
 */
@Injectable()
export class RecordingResolveAdapter implements RecordingResolvePort {
  constructor(private readonly recording: RecordingService) {}

  async resolveOnSessionEnd(input: {
    mediaSessionId: string;
    reason: 'HOST_DISCONNECT' | 'SESSION_ENDED';
  }): Promise<void> {
    await this.recording.resolveOnSessionEnd(input);
  }
}
