import { Injectable } from '@nestjs/common';

/**
 * The presence-segment seam (feature 013, plan "Deferred dependencies"; the
 * RECORDING_RESOLVE_PORT precedent). `ParticipantMediaState` collapses reconnect
 * cycles (it keeps only latest-cycle markers), so the segment-sum invariant needs a
 * durable, append-only per-segment ledger. 004 invokes this port at its three
 * presence transitions — first CONNECTED (open), clean leave (close LEAVE), and the
 * reconcile-sweeper drop (close DROPPED) — so feature 013's AttendanceSegment ledger
 * captures every present interval. The default {@link NoopPresenceSegmentAdapter} is a
 * no-op (no attendance feature present); feature 013's AttendanceModule binds the REAL
 * PresenceSegmentAdapter (→ AttendanceSegmentRecorder) via a forwardRef so MediaModule
 * has no hard dependency on AttendanceModule. 004's behavior is otherwise unchanged.
 */
export interface PresenceSegmentPort {
  /** Open a present interval for an identity (first CONNECTED, or a reconnect). */
  openSegment(input: {
    mediaSessionId: string;
    meetingId: string;
    organizationId: string;
    resolvedIdentityKey: string;
    accountId?: string | null;
    guestIdentityId?: string | null;
    participantId?: string | null;
    startedAt: Date;
  }): Promise<void>;

  /** Close the single OPEN interval for an identity (clean leave / sweeper drop). */
  closeSegment(input: {
    mediaSessionId: string;
    resolvedIdentityKey: string;
    endedAt: Date;
    closeReason: 'LEAVE' | 'DROPPED';
  }): Promise<void>;
}

export const PRESENCE_SEGMENT_PORT = Symbol('PRESENCE_SEGMENT_PORT');

/** Safe default: a no-op (no attendance feature, or segment capture not applicable). */
@Injectable()
export class NoopPresenceSegmentAdapter implements PresenceSegmentPort {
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
    void input;
  }

  async closeSegment(input: {
    mediaSessionId: string;
    resolvedIdentityKey: string;
    endedAt: Date;
    closeReason: 'LEAVE' | 'DROPPED';
  }): Promise<void> {
    void input;
  }
}
