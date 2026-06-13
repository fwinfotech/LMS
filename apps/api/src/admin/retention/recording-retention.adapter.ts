import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../../database/database.module.js';
import {
  DefaultRecordingRetentionPolicyAdapter,
  type RecordingRetentionDecision,
  type RecordingRetentionPolicyPort,
} from '../../recording/recording-retention-policy.port.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * T028 — the REAL org-backed RECORDING retention adapter (US4; fills the 008 seam).
 * Implements the FROZEN `RecordingRetentionPolicyPort` exactly (same `policyFor`
 * signature) — the binding swaps, recording.service.ts + the sweeper are UNCHANGED.
 * When the org has a RECORDING `RetentionPolicy` row it returns `retainUntil =
 * meetingEndedAt + orgDays`; with no row it DELEGATES to the default adapter (the
 * env/per-vertical window) so behavior is unchanged until configured. A live recording
 * (meetingEndedAt null) is never due (Article X). `legalHold` stays the per-row column.
 */
@Injectable()
export class RecordingRetentionAdapter implements RecordingRetentionPolicyPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly fallback: DefaultRecordingRetentionPolicyAdapter,
  ) {}

  async policyFor(input: {
    meetingId: string;
    meetingEndedAt: Date | null;
    vertical?: string | null;
  }): Promise<RecordingRetentionDecision> {
    if (input.meetingEndedAt === null) {
      return { retainUntil: null, legalHold: false };
    }
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: input.meetingId },
      select: { organizationId: true },
    });
    if (meeting === null) {
      return this.fallback.policyFor(input);
    }
    const policy = await this.prisma.retentionPolicy.findUnique({
      where: {
        organizationId_dataClass: {
          organizationId: meeting.organizationId,
          dataClass: 'RECORDING',
        },
      },
    });
    if (policy === null || policy.mode !== 'DAYS' || policy.retentionDays === null) {
      return this.fallback.policyFor(input);
    }
    const retainUntil = new Date(
      input.meetingEndedAt.getTime() + policy.retentionDays * DAY_MS,
    );
    return { retainUntil, legalHold: false };
  }
}
