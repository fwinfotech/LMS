import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import {
  type AttendanceRetentionDecision,
  type AttendanceRetentionPort,
  NoPrematureDeletionRetentionAdapter,
} from '../../attendance/attendance-retention.port.js';
import { PRISMA } from '../../database/database.module.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * T028 — the REAL org-backed ATTENDANCE retention adapter (US4; fills the 013 seam).
 * Implements the FROZEN `AttendanceRetentionPort` exactly (same `policyFor({organizationId,
 * meetingId})` signature) — the binding swaps, the attendance services are UNCHANGED. With
 * no org row it DELEGATES to the never-due default (attendance is evidence — retained, the
 * unchanged behavior). When the org sets a DAYS value it returns `retainUntil = the
 * session's end + orgDays` (the session is the meeting's most-recent ended MediaSession);
 * with no ended session yet it stays never-due. `legalHold` is the never-due/append-only
 * default (US5 records a hold; attendance is already preserved).
 */
@Injectable()
export class AttendanceRetentionAdapter implements AttendanceRetentionPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly fallback: NoPrematureDeletionRetentionAdapter,
  ) {}

  async policyFor(input: {
    organizationId: string;
    meetingId: string;
  }): Promise<AttendanceRetentionDecision> {
    const policy = await this.prisma.retentionPolicy.findUnique({
      where: {
        organizationId_dataClass: {
          organizationId: input.organizationId,
          dataClass: 'ATTENDANCE',
        },
      },
    });
    if (policy === null || policy.mode !== 'DAYS' || policy.retentionDays === null) {
      // No org row → the never-due safe default (evidence retained).
      return this.fallback.policyFor(input);
    }
    // The window base = the meeting's most-recent ended session; never-due until one ends.
    const session = await this.prisma.mediaSession.findFirst({
      where: { meetingId: input.meetingId, endedAt: { not: null } },
      orderBy: { endedAt: 'desc' },
      select: { endedAt: true },
    });
    if (session?.endedAt == null) {
      return { retainUntil: null, legalHold: false };
    }
    const retainUntil = new Date(session.endedAt.getTime() + policy.retentionDays * DAY_MS);
    return { retainUntil, legalHold: false };
  }
}
