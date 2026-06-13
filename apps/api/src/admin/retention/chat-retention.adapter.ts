import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import {
  DefaultRetentionPolicyAdapter,
  type RetentionDecision,
  type RetentionPolicyPort,
} from '../../chat/retention-policy.port.js';
import { PRISMA } from '../../database/database.module.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * T028 — the REAL org-backed CHAT retention adapter (US4; fills the 006 seam). Implements
 * the FROZEN `RetentionPolicyPort` interface exactly (same `retentionFor({meetingId,
 * meetingEndedAt})` signature) — the binding swaps, chat.service.ts + the sweeper are
 * UNCHANGED. When the org has a CHAT `RetentionPolicy` row it returns `retainUntil =
 * meetingEndedAt + orgDays`; with no row it DELEGATES to the default adapter (the
 * identical env-default window) so behavior is unchanged until configured. A live
 * meeting (meetingEndedAt null) is never due (Article X). `legalHold` stays the per-row
 * column the sweeper reads (US5 sets it) — this policy never asserts a hold.
 */
@Injectable()
export class ChatRetentionAdapter implements RetentionPolicyPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly fallback: DefaultRetentionPolicyAdapter,
  ) {}

  async retentionFor(input: {
    meetingId: string;
    meetingEndedAt: Date | null;
  }): Promise<RetentionDecision> {
    if (input.meetingEndedAt === null) {
      return { retainUntil: null, legalHold: false };
    }
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: input.meetingId },
      select: { organizationId: true },
    });
    if (meeting === null) {
      return this.fallback.retentionFor(input);
    }
    const policy = await this.prisma.retentionPolicy.findUnique({
      where: {
        organizationId_dataClass: {
          organizationId: meeting.organizationId,
          dataClass: 'CHAT',
        },
      },
    });
    if (policy === null || policy.mode !== 'DAYS' || policy.retentionDays === null) {
      // No org row (or a non-DAYS value chat can't take) → the safe env default.
      return this.fallback.retentionFor(input);
    }
    const retainUntil = new Date(
      input.meetingEndedAt.getTime() + policy.retentionDays * DAY_MS,
    );
    return { retainUntil, legalHold: false };
  }
}
