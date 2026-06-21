import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../../database/database.module.js';
import type { RoomCapacityPort } from '../../lobby/room-capacity.port.js';
import { EntitlementService } from '../entitlement.service.js';

/**
 * T031 — the real org-backed RoomCapacityPort (003). `capacityFor(meetingId)` resolves
 * the meeting's org (the global client filtered by the meeting id), then returns the
 * org's `maxRoomParticipants` (null = no cap / no plan — the documented default).
 *
 * The RoomCapacityPort INTERFACE (apps/api/src/lobby/room-capacity.port.ts) is NOT
 * touched; only the binding is repointed. The lobby service is UNCHANGED.
 */
@Injectable()
export class RoomCapacityAdapter implements RoomCapacityPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly entitlements: EntitlementService,
  ) {}

  async capacityFor(meetingId: string): Promise<number | null> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { organizationId: true },
    });
    if (meeting === null) return null;
    const { limits } = await this.entitlements.resolve(meeting.organizationId);
    return limits.maxRoomParticipants;
  }
}
