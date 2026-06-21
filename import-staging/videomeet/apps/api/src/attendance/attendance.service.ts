import { Inject, Injectable } from '@nestjs/common';
import type { AttendanceRecord, MediaSession, PrismaClient } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { PRISMA } from '../database/database.module.js';
import { AttendanceDerivationService } from './attendance-derivation.service.js';
import { CompletionRuleReader } from './completion-rule.reader.js';
import { evaluateVerdict } from './completion-rule.evaluator.js';
import {
  characterizeLateEarly,
  computeEffectiveLength,
} from './effective-length.js';
import { computeParticipationScore } from './participation-score.js';
import { API_ENV, type ApiEnv } from '../config/env.js';

export interface DeriveResult {
  records: AttendanceRecord[];
  effectiveLengthSec: number;
  effectiveLengthBasis: string;
}

/**
 * T021/T031 — the per-session derive-on-read / derive-on-finalize engine (US1+US2). For a
 * MediaSession it derives each participant's segment-sum summary (AttendanceDerivationService),
 * evaluates the completion rule server-side (CompletionRuleReader + evaluateVerdict),
 * computes the participation score (non-content), and UPSERTS one AttendanceRecord per
 * (mediaSessionId, resolvedIdentityKey) — PRESERVING any existing override (R4: an override
 * is never cleared by a later derivation). Re-running yields the identical row set
 * (idempotent / reconciling). Reads/writes the raw global PRISMA.
 */
@Injectable()
export class AttendanceService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly derivation: AttendanceDerivationService,
    private readonly ruleReader: CompletionRuleReader,
  ) {}

  /** Resolve a session by id, tenant-scoped (raw client). */
  async findSession(
    mediaSessionId: string,
    organizationId: string,
  ): Promise<MediaSession | null> {
    return this.prisma.mediaSession.findFirst({
      where: { id: mediaSessionId, organizationId },
    });
  }

  /**
   * Derive + evaluate + upsert every record for a session. `correlationId` and
   * `finalize` (set finalizedAt) flow from the caller (finalize endpoint or derive-on-read).
   */
  async deriveSession(
    session: MediaSession,
    options: { correlationId?: string; finalize?: boolean } = {},
  ): Promise<DeriveResult> {
    const corr = options.correlationId ?? newCorrelationId();
    const derived = await this.derivation.deriveSession(session);

    const meeting = await this.prisma.meeting.findUnique({
      where: { id: session.meetingId },
      select: { durationMinutes: true, startedAt: true },
    });
    const occurrence =
      session.occurrenceId !== null
        ? await this.prisma.meetingOccurrence.findUnique({
            where: { id: session.occurrenceId },
            select: { durationMinutes: true, startsAt: true },
          })
        : null;

    const effective = computeEffectiveLength({
      sessionStartedAt: session.startedAt,
      sessionEndedAt: session.endedAt,
      scheduledDurationMinutes:
        occurrence?.durationMinutes ?? meeting?.durationMinutes ?? 0,
      scheduledStartAt: occurrence?.startsAt ?? meeting?.startedAt ?? session.startedAt,
    });

    const resolved = await this.ruleReader.resolveForMeeting(session.meetingId);
    const finalizedAt = options.finalize === true ? new Date() : undefined;

    const records: AttendanceRecord[] = [];
    for (const d of derived) {
      const verdict = evaluateVerdict(
        d.creditedDurationSec,
        effective.effectiveLengthSec,
        resolved.rule,
      );
      const { lateJoin, earlyLeave } = characterizeLateEarly({
        firstJoinAtMs: d.firstJoinAt?.getTime() ?? null,
        lastLeaveAtMs: d.lastLeaveAt?.getTime() ?? null,
        effective,
        lateJoinGraceSec: this.env.attendanceLateJoinGraceSec,
        earlyLeaveMarginSec: this.env.attendanceEarlyLeaveMarginSec,
      });
      const score = computeParticipationScore({
        creditedDurationSec: d.creditedDurationSec,
        effectiveLengthSec: effective.effectiveLengthSec,
        segmentCount: d.segmentCount,
        breakoutDurationSec: d.breakoutDurationSec,
      });

      const record = await this.prisma.attendanceRecord.upsert({
        where: {
          mediaSessionId_resolvedIdentityKey: {
            mediaSessionId: session.id,
            resolvedIdentityKey: d.resolvedIdentityKey,
          },
        },
        create: {
          organizationId: session.organizationId,
          mediaSessionId: session.id,
          meetingId: session.meetingId,
          occurrenceId: session.occurrenceId,
          resolvedIdentityKey: d.resolvedIdentityKey,
          accountId: d.accountId,
          guestIdentityId: d.guestIdentityId,
          displayName: d.displayName,
          creditedDurationSec: d.creditedDurationSec,
          firstJoinAt: d.firstJoinAt,
          lastLeaveAt: d.lastLeaveAt,
          segmentCount: d.segmentCount,
          breakoutDurationSec: d.breakoutDurationSec,
          effectiveLengthSec: effective.effectiveLengthSec,
          effectiveLengthBasis: effective.effectiveLengthBasis,
          lateJoin,
          earlyLeave,
          derivedVerdict: verdict,
          appliedRuleSource: resolved.appliedRuleSource,
          appliedMinMinutes: resolved.rule.minMinutes ?? null,
          appliedMinPercent: resolved.rule.minPercent ?? null,
          participationScore: score.score,
          scoreInputs: { ...score.inputs },
          ...(finalizedAt !== undefined ? { finalizedAt } : {}),
          derivedAt: new Date(),
          correlationId: corr,
        },
        // Re-derivation refreshes the DERIVED baseline; the override columns are NEVER
        // written here, so a recorded host override is preserved (R4).
        update: {
          accountId: d.accountId,
          guestIdentityId: d.guestIdentityId,
          displayName: d.displayName,
          creditedDurationSec: d.creditedDurationSec,
          firstJoinAt: d.firstJoinAt,
          lastLeaveAt: d.lastLeaveAt,
          segmentCount: d.segmentCount,
          breakoutDurationSec: d.breakoutDurationSec,
          effectiveLengthSec: effective.effectiveLengthSec,
          effectiveLengthBasis: effective.effectiveLengthBasis,
          lateJoin,
          earlyLeave,
          derivedVerdict: verdict,
          appliedRuleSource: resolved.appliedRuleSource,
          appliedMinMinutes: resolved.rule.minMinutes ?? null,
          appliedMinPercent: resolved.rule.minPercent ?? null,
          participationScore: score.score,
          scoreInputs: { ...score.inputs },
          ...(finalizedAt !== undefined ? { finalizedAt } : {}),
          derivedAt: new Date(),
          correlationId: corr,
        },
      });
      records.push(record);
    }

    return {
      records,
      effectiveLengthSec: effective.effectiveLengthSec,
      effectiveLengthBasis: effective.effectiveLengthBasis,
    };
  }
}
