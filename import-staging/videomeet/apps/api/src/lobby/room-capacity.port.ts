import { Injectable } from '@nestjs/common';

/**
 * T021 — per-meeting capacity seam (R8/C8 — feature 015/002 owns plan limits).
 * `capacityFor` returns the max number of simultaneously ADMITTED participants,
 * or `null` for no cap. The default adapter returns `null` (admission always
 * proceeds), mirroring 002's UnlimitedPlanLimitsAdapter. Feature 015/002
 * replaces the binding WITHOUT changing this interface.
 */
export interface RoomCapacityPort {
  capacityFor(meetingId: string): Promise<number | null>;
}

export const ROOM_CAPACITY_PORT = Symbol('ROOM_CAPACITY_PORT');

/** Default binding: no capacity cap (feature 015 not built). */
@Injectable()
export class UnlimitedRoomCapacityAdapter implements RoomCapacityPort {
  async capacityFor(): Promise<number | null> {
    return null;
  }
}
