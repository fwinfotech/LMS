import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../../database/database.module.js';
import type { MediaCapacityPort } from '../../media/media-capacity.port.js';
import { EntitlementService } from '../entitlement.service.js';

/**
 * T032 — the real org-backed MediaCapacityPort (004). `capacityFor(meetingId)` resolves
 * the meeting's org, then returns the org's `maxMediaParticipants` (null = no cap / no
 * plan — the documented default).
 *
 * The MediaCapacityPort INTERFACE (apps/api/src/media/media-capacity.port.ts) is NOT
 * touched; only the binding is repointed. The media service is UNCHANGED.
 */
@Injectable()
export class MediaCapacityAdapter implements MediaCapacityPort {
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
    return limits.maxMediaParticipants;
  }
}
