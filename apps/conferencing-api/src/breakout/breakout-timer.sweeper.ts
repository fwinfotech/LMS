import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { BreakoutSession, MediaSession, PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { BreakoutEvents } from '../audit/breakout-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { SESSION_REALTIME_PORT, type SessionRealtimePort } from '../media/session-realtime.port.js';
import { toBreakoutClosingWarningPayload } from './breakout.mappers.js';
import { BreakoutReturnService } from './breakout-return.service.js';

/**
 * T061 — the server-authoritative breakout-timer sweeper (US6, Article X). Modeled
 * on 004's SessionReconcileSweeper / 006's ChatRetentionSweeper: every minute (when
 * BREAKOUT_TIMER_SWEEP_ENABLED) three FOR UPDATE SKIP LOCKED claims per run —
 * (1) closing-warning: OPEN sessions where closingWarningAt <= now AND
 * warningEmittedAt IS NULL → set warningEmittedAt (idempotent guard) + publish a
 * breakoutClosingWarning delta to the members' identity rooms; (2) auto-return: OPEN
 * sessions where timerEndsAt <= now → the SHARED BreakoutReturnService.returnAll
 * ({ reason:'timer_expired' }) (guarded OPEN→CLOSED, EXACTLY-ONCE; a duplicate tick
 * matches 0 rows; a missed tick is claimed by timerEndsAt <= now AND status=OPEN;
 * never re-opens closed rooms) + record breakout.timer_expired (SYSTEM); (3) parent
 * ended: OPEN sessions whose parent MediaSession.endedAt IS NOT NULL → returnAll
 * ({ reason:'parent_ended' }) so a breakout never outlives its parent. Emits a per-run
 * heartbeat Pino log. Tests invoke sweepDueTimers() directly (the harness skips
 * ScheduleModule.forRoot() under NODE_ENV==='test').
 */
@Injectable()
export class BreakoutTimerSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    private readonly returns: BreakoutReturnService,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async scheduledSweep(): Promise<void> {
    if (!this.env.breakoutTimerSweepEnabled) return;
    await this.sweepDueTimers();
  }

  /** Directly-invocable sweep (tests call this, no @Cron wait). Returns the counts. */
  async sweepDueTimers(batchSize = 200): Promise<{ warned: number; returned: number }> {
    const ranAt = new Date();
    const warned = await this.sweepClosingWarnings(ranAt, batchSize);
    const returnedByTimer = await this.sweepAutoReturns(ranAt, batchSize);
    const returnedByParent = await this.sweepParentEnded(ranAt, batchSize);
    const returned = returnedByTimer + returnedByParent;

    this.logger.log(
      {
        sweeper: 'breakout-timer',
        ranAt: ranAt.toISOString(),
        warned,
        returned,
      },
      'sweeper heartbeat',
    );
    return { warned, returned };
  }

  /** (1) Closing-warning: claim warn-due sessions, set warningEmittedAt, publish delta. */
  private async sweepClosingWarnings(ranAt: Date, batchSize: number): Promise<number> {
    const due = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "BreakoutSession"
          WHERE "status" = 'OPEN'
            AND "warningEmittedAt" IS NULL
            AND "closingWarningAt" IS NOT NULL
            AND "closingWarningAt" <= ${ranAt}
            AND "timerEndsAt" IS NOT NULL
            AND "timerEndsAt" > ${ranAt}
          ORDER BY "closingWarningAt" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });

    let warned = 0;
    for (const id of due) {
      // Guarded set (idempotent — a second sweep matches 0 rows → no re-warn).
      const set = await this.prisma.breakoutSession.updateMany({
        where: { id, status: 'OPEN', warningEmittedAt: null },
        data: { warningEmittedAt: ranAt },
      });
      if (set.count !== 1) continue;
      const session = await this.prisma.breakoutSession.findUnique({ where: { id } });
      if (session === null || session.timerEndsAt === null) continue;
      const memberKeys = await this.memberIdentityKeys(session.organizationId, id);
      const graceSec = Math.max(
        0,
        Math.round((session.timerEndsAt.getTime() - ranAt.getTime()) / 1000),
      );
      this.realtime.breakoutClosingWarning(
        session.meetingId,
        memberKeys,
        toBreakoutClosingWarningPayload({
          meetingId: session.meetingId,
          breakoutSessionId: session.id,
          endsAt: session.timerEndsAt,
          graceSec,
        }),
      );
      warned += 1;
    }
    return warned;
  }

  /** (2) Auto-return: claim return-due sessions, returnAll(timer_expired) + SYSTEM audit. */
  private async sweepAutoReturns(ranAt: Date, batchSize: number): Promise<number> {
    const due = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "BreakoutSession"
          WHERE "status" = 'OPEN'
            AND "timerEndsAt" IS NOT NULL
            AND "timerEndsAt" <= ${ranAt}
          ORDER BY "timerEndsAt" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });

    let returned = 0;
    for (const id of due) {
      const handled = await this.returnSession(id, 'timer_expired');
      if (handled) returned += 1;
    }
    return returned;
  }

  /** (3) Parent ended: claim OPEN sessions whose parent MediaSession ended → returnAll. */
  private async sweepParentEnded(ranAt: Date, batchSize: number): Promise<number> {
    void ranAt;
    const due = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "bs"."id" AS "id" FROM "BreakoutSession" "bs"
          JOIN "MediaSession" "ms" ON "ms"."id" = "bs"."mediaSessionId"
          WHERE "bs"."status" = 'OPEN'
            AND "ms"."endedAt" IS NOT NULL
          LIMIT ${batchSize}
          FOR UPDATE OF "bs" SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });

    let returned = 0;
    for (const id of due) {
      const handled = await this.returnSession(id, 'parent_ended');
      if (handled) returned += 1;
    }
    return returned;
  }

  /** Shared per-session return: load the session + parent, call the shared returnAll. */
  private async returnSession(
    breakoutSessionId: string,
    reason: 'timer_expired' | 'parent_ended',
  ): Promise<boolean> {
    const session: BreakoutSession | null = await this.prisma.breakoutSession.findUnique({
      where: { id: breakoutSessionId },
    });
    if (session === null || session.status !== 'OPEN') return false;
    const mediaSession: MediaSession | null = await this.prisma.mediaSession.findUnique({
      where: { id: session.mediaSessionId },
    });
    if (mediaSession === null) return false;
    const cid = correlationId();

    const outcome = await this.returns.returnAll({
      session,
      mediaSession,
      actor: { actorType: 'SYSTEM' },
      meetingId: session.meetingId,
      organizationId: session.organizationId,
      reason,
      correlationId: cid,
    });

    // The SYSTEM timer-expired marker is recorded ONLY when the return actually fired
    // (exactly-once: a no-op return — already closed — records nothing).
    if (outcome.changed && reason === 'timer_expired') {
      await this.audit.record(
        BreakoutEvents.timerExpired({
          organizationId: session.organizationId,
          breakoutSessionId: session.id,
          correlationId: cid,
        }),
      );
      await this.prisma.breakoutEvent.create({
        data: {
          organizationId: session.organizationId,
          breakoutSessionId: session.id,
          mediaSessionId: session.mediaSessionId,
          meetingId: session.meetingId,
          eventType: 'TIMER_EXPIRED',
          actorType: 'SYSTEM',
          correlationId: cid,
        },
      });
    }
    return outcome.changed;
  }

  /** The current member identity keys of an OPEN breakout (for the warning delta). */
  private async memberIdentityKeys(
    organizationId: string,
    breakoutSessionId: string,
  ): Promise<string[]> {
    const rows = await this.prisma.breakoutMembership.findMany({
      where: {
        organizationId,
        breakoutSessionId,
        leftAt: null,
        roomId: { not: null },
      },
      select: { resolvedIdentityKey: true },
    });
    return rows.map((r) => r.resolvedIdentityKey);
  }
}
