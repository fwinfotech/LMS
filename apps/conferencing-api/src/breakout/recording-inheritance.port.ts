import { Injectable } from '@nestjs/common';

/**
 * T020 — the recording-inheritance seam (FR-019/FR-020/US8; owned by 008). A
 * breakout INHERITS the parent room's recording posture and stores NO policy of its
 * own. The breakout reads this to surface the inherited recording posture
 * (read-through, never a per-breakout control). The default
 * {@link NoRecordingInheritanceAdapter} reports `recordingActive:false` — the safe
 * NON-WEAKENING default (never weakening, never blocking; 008 owns capture/
 * indicator). When 008 lands it REPLACES the binding without reshaping the model;
 * the breakout simply carries the parent posture down. Reuses the 005 recording-
 * state shape.
 */

export interface RecordingInheritanceState {
  /** Whether the parent room is being recorded (inherited into every breakout). */
  readonly recordingActive: boolean;
}

export interface RecordingInheritancePort {
  recordingStateFor(meetingId: string): Promise<RecordingInheritanceState>;
}

export const RECORDING_INHERITANCE_PORT = Symbol('RECORDING_INHERITANCE_PORT');

/** Safe non-weakening default: not recording (008 owns the capture/indicator). */
@Injectable()
export class NoRecordingInheritanceAdapter implements RecordingInheritancePort {
  async recordingStateFor(meetingId: string): Promise<RecordingInheritanceState> {
    void meetingId;
    return { recordingActive: false };
  }
}
