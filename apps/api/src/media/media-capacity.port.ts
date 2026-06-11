import { Injectable } from '@nestjs/common';

/**
 * T019 — per-meeting media capacity seam (R2/C2 — feature 015/002 owns plan
 * limits; FR-028). `capacityFor` returns the max number of simultaneously
 * connected media participants, or `null` for no cap. The default adapter returns
 * `null` (join always proceeds), mirroring 002's UnlimitedPlanLimitsAdapter and
 * 003's UnlimitedRoomCapacityAdapter. Feature 015/002 replaces the binding
 * WITHOUT changing this interface.
 */
export interface MediaCapacityPort {
  capacityFor(meetingId: string): Promise<number | null>;
}

export const MEDIA_CAPACITY_PORT = Symbol('MEDIA_CAPACITY_PORT');

/** Default binding: no capacity cap (feature 015 not built). */
@Injectable()
export class UnlimitedMediaCapacityAdapter implements MediaCapacityPort {
  async capacityFor(): Promise<number | null> {
    return null;
  }
}
