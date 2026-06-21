import { Inject, Injectable } from '@nestjs/common';
import type { BreakoutSession, PrismaClient } from '@repo/conferencing-db';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { BreakoutEvents } from '../audit/breakout-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { toBreakoutTimer } from './breakout.mappers.js';
import { computeExtend, computeTimerInstants } from './breakout.resolvers.js';
import type { BreakoutPrincipal } from './breakout.service.js';
import { BreakoutService, notFound, noTimer, notOpen } from './breakout.service.js';
import type { BreakoutTimerDto } from './dto/breakout.dto.js';

/**
 * T059 — set/extend/clear the server-authoritative timer (LWW). Host-only. Clients
 * never own the countdown (the server computes remainingSec). set/extend re-arm the
 * closing warning (warningEmittedAt cleared). Each change records the audit + a
 * BreakoutEvent and publishes a breakoutState delta (the layout carries the timer).
 * Also called by BreakoutService.openBreakouts when a timer is supplied at open.
 * Raw PrismaClient org-claim scoping.
 */
@Injectable()
export class BreakoutTimerService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly base: BreakoutService,
    private readonly audit: AuditRecorder,
  ) {}

  async setTimer(input: {
    sessionToken: string;
    meetingId: string;
    durationSec: number;
    correlationId: string;
  }): Promise<BreakoutTimerDto> {
    const { principal, session, breakout } = await this.resolveOpen(
      input.sessionToken,
      input.meetingId,
      {
        attemptedAction: 'set_timer',
        correlationId: input.correlationId,
      },
    );
    const now = new Date();
    const { timerEndsAt, closingWarningAt } = computeTimerInstants(
      input.durationSec,
      now,
      this.env.breakoutClosingWarningSec,
    );
    const updated = await this.prisma.breakoutSession.update({
      where: { id: breakout.id },
      data: {
        timerEndsAt,
        closingWarningAt,
        warningEmittedAt: null,
        timerSetByAccountId: principal.accountId ?? null,
        timerSetAt: now,
      },
    });
    await this.audit.record(
      BreakoutEvents.timerSet({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        breakoutSessionId: breakout.id,
        endsAt: timerEndsAt.toISOString(),
        correlationId: input.correlationId,
      }),
    );
    await this.base.appendEvent({
      principal,
      breakoutSessionId: breakout.id,
      mediaSessionId: session.id,
      eventType: 'TIMER_SET',
      correlationId: input.correlationId,
      newValue: { endsAt: timerEndsAt.toISOString() },
    });
    await this.base.publishState(principal, updated, session.id);
    return this.requireTimerDto(updated, now);
  }

  async extendTimer(input: {
    sessionToken: string;
    meetingId: string;
    extendBySec: number;
    correlationId: string;
  }): Promise<BreakoutTimerDto> {
    const { principal, session, breakout } = await this.resolveOpen(
      input.sessionToken,
      input.meetingId,
      {
        attemptedAction: 'extend_timer',
        correlationId: input.correlationId,
      },
    );
    if (breakout.timerEndsAt === null) throw noTimer();
    const now = new Date();
    const previousEndsAt = breakout.timerEndsAt;
    const { timerEndsAt, closingWarningAt, rearmWarning } = computeExtend(
      previousEndsAt,
      input.extendBySec,
      now,
      this.env.breakoutClosingWarningSec,
    );
    const updated = await this.prisma.breakoutSession.update({
      where: { id: breakout.id },
      data: {
        timerEndsAt,
        closingWarningAt,
        ...(rearmWarning ? { warningEmittedAt: null } : {}),
        timerSetByAccountId: principal.accountId ?? null,
        timerSetAt: now,
      },
    });
    await this.audit.record(
      BreakoutEvents.timerExtended({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        breakoutSessionId: breakout.id,
        previousEndsAt: previousEndsAt.toISOString(),
        endsAt: timerEndsAt.toISOString(),
        correlationId: input.correlationId,
      }),
    );
    await this.base.appendEvent({
      principal,
      breakoutSessionId: breakout.id,
      mediaSessionId: session.id,
      eventType: 'TIMER_EXTENDED',
      correlationId: input.correlationId,
      previousValue: { endsAt: previousEndsAt.toISOString() },
      newValue: { endsAt: timerEndsAt.toISOString() },
    });
    await this.base.publishState(principal, updated, session.id);
    return this.requireTimerDto(updated, now);
  }

  async clearTimer(input: {
    sessionToken: string;
    meetingId: string;
    correlationId: string;
  }): Promise<BreakoutTimerDto | null> {
    const { principal, session, breakout } = await this.resolveOpen(
      input.sessionToken,
      input.meetingId,
      {
        attemptedAction: 'clear_timer',
        correlationId: input.correlationId,
      },
    );
    const updated = await this.prisma.breakoutSession.update({
      where: { id: breakout.id },
      data: {
        timerEndsAt: null,
        closingWarningAt: null,
        warningEmittedAt: null,
        timerSetByAccountId: principal.accountId ?? null,
        timerSetAt: new Date(),
      },
    });
    await this.audit.record(
      BreakoutEvents.timerSet({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        breakoutSessionId: breakout.id,
        endsAt: null,
        correlationId: input.correlationId,
      }),
    );
    await this.base.appendEvent({
      principal,
      breakoutSessionId: breakout.id,
      mediaSessionId: session.id,
      eventType: 'TIMER_SET',
      correlationId: input.correlationId,
      newValue: { endsAt: null },
    });
    await this.base.publishState(principal, updated, session.id);
    return null;
  }

  // --- internals --------------------------------------------------------------

  private async resolveOpen(
    sessionToken: string,
    meetingId: string,
    ctx: { attemptedAction: string; correlationId: string },
  ): Promise<{ principal: BreakoutPrincipal; session: { id: string }; breakout: BreakoutSession }> {
    const principal = await this.base.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    await this.base.requireHost(principal, {
      attemptedAction: ctx.attemptedAction,
      targetType: 'Meeting',
      targetId: principal.meetingId,
      correlationId: ctx.correlationId,
    });
    const session = await this.base.findSession(principal);
    if (session === null) throw notOpen();
    const breakout = await this.base.requireOpenBreakout(principal, session.id);
    return { principal, session, breakout };
  }

  private requireTimerDto(session: BreakoutSession, now: Date): BreakoutTimerDto {
    const dto = toBreakoutTimer(session, now);
    if (dto === null) {
      // Defensive: a set/extend always leaves a timer present.
      throw noTimer();
    }
    return dto;
  }
}
