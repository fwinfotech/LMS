import { Injectable } from '@nestjs/common';

import type { PresenceSegmentPort } from '../media/presence-segment.port.js';
import { AttendanceSegmentRecorder } from './attendance-segment-recorder.service.js';

/**
 * T018 — the REAL PresenceSegmentPort adapter (feature 013). Delegates 004's three
 * presence transitions (first CONNECTED open / clean-leave close / sweeper-drop close)
 * to the AttendanceSegmentRecorder (the append-only segment ledger). Bound into
 * MediaModule via a forwardRef so 004 captures presence segments without a hard
 * MediaModule→AttendanceModule dependency (the recorder reads only the global PRISMA).
 */
@Injectable()
export class PresenceSegmentAdapter implements PresenceSegmentPort {
  constructor(private readonly recorder: AttendanceSegmentRecorder) {}

  async openSegment(input: {
    mediaSessionId: string;
    meetingId: string;
    organizationId: string;
    resolvedIdentityKey: string;
    accountId?: string | null;
    guestIdentityId?: string | null;
    participantId?: string | null;
    startedAt: Date;
  }): Promise<void> {
    await this.recorder.openSegment(input);
  }

  async closeSegment(input: {
    mediaSessionId: string;
    resolvedIdentityKey: string;
    endedAt: Date;
    closeReason: 'LEAVE' | 'DROPPED';
  }): Promise<void> {
    await this.recorder.closeSegment(input);
  }
}
