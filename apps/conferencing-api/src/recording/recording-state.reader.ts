import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import type {
  RecordingInheritancePort,
  RecordingInheritanceState,
} from '../breakout/recording-inheritance.port.js';
import { PRISMA } from '../database/database.module.js';
import type { ShareRecordingPort, ShareRecordingState } from '../media/share-recording.port.js';

/**
 * T062 — the LIVE recording-state reader (the 004→008 stub→real replacement). This
 * feature OWNS MediaSession.recordingActive (driven by the start/stop transaction);
 * the reader exposes the REAL live recording posture for a room so the 005
 * ShareRecordingPort and the 007 RecordingInheritancePort can observe it (replacing
 * their safe `recordingActive:false` stubs). Reads the live MediaSession via the raw
 * PrismaClient; returns `false` when no live session exists. The CONSENT half of the
 * 005/007 seams remains 012's — this feature replaces only the recording half.
 */
@Injectable()
export class RecordingStateReader {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async recordingStateFor(
    meetingId: string,
  ): Promise<{ recordingActive: boolean; activeRecordingId: string | null }> {
    const session = await this.prisma.mediaSession.findFirst({
      where: { meetingId },
      orderBy: { startedAt: 'desc' },
      select: { recordingActive: true, activeRecordingId: true, endedAt: true },
    });
    if (session === null || session.endedAt !== null) {
      return { recordingActive: false, activeRecordingId: null };
    }
    return {
      recordingActive: session.recordingActive,
      activeRecordingId: session.activeRecordingId,
    };
  }
}

/**
 * The LIVE 005 ShareRecordingPort adapter — the recording half real (reads the live
 * recordingActive), the consent half still the safe default (sharingGatedOnConsent
 * false, owned by 012). Replaces NoRecordingShareAdapter (T062).
 */
@Injectable()
export class LiveRecordingShareAdapter implements ShareRecordingPort {
  constructor(private readonly reader: RecordingStateReader) {}

  async recordingStateFor(meetingId: string): Promise<ShareRecordingState> {
    const state = await this.reader.recordingStateFor(meetingId);
    return { recordingActive: state.recordingActive, sharingGatedOnConsent: false };
  }
}

/**
 * The LIVE 007 RecordingInheritancePort adapter — a breakout inherits the REAL
 * parent recording posture. Replaces NoRecordingInheritanceAdapter (T062).
 */
@Injectable()
export class LiveRecordingInheritanceAdapter implements RecordingInheritancePort {
  constructor(private readonly reader: RecordingStateReader) {}

  async recordingStateFor(meetingId: string): Promise<RecordingInheritanceState> {
    const state = await this.reader.recordingStateFor(meetingId);
    return { recordingActive: state.recordingActive };
  }
}
