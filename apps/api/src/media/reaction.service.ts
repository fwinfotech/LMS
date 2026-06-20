import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MediaSession, PrismaClient, ReactionKind } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { EngagementEvents } from '../audit/engagement-events.js';
import { loadApiEnv } from '../config/env.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import type { ReactionKindWire, ReactionReceiptDto } from './dto/engagement.dto.js';
import {
  ModerationService,
  type ModerationPrincipal,
} from './moderation.service.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from './session-realtime.port.js';

/**
 * Feature 038 — the EPHEMERAL REACTION service (US3, FR-006). A participant sends an
 * emoji reaction from a FIXED vocabulary; reactions are ephemeral (NO per-participant
 * row), per-identity RATE-LIMITED (429 REACTION_RATE_LIMITED), and persisted +
 * audited as per-(session, reaction, window) AGGREGATES only (reaction-aggregate-only
 * invariant). The window is floored to REACTION_WINDOW_SEC; the count is mutated via
 * an atomic increment (an idempotent upsert keyed on the @@unique window). Reuses
 * ModerationService.resolvePrincipal for the in-handler session-token verification
 * (R6) — NO new token verification. Raw PrismaClient org-claim scoping (the
 * 004/005/027 split). The committed burst is re-emitted push-only through
 * SESSION_REALTIME_PORT (no-op when disabled).
 *
 * The rate limiter is a BEST-EFFORT per-instance in-memory token bucket at MVP (the
 * spec's non-functional note); a cluster-safe limiter is a scale follow-up.
 */
@Injectable()
export class ReactionService {
  /** Per-(identity, reaction, windowStart) send counts — the in-memory rate-limit state. */
  private readonly buckets = new Map<string, number>();

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly moderation: ModerationService,
    @Inject(SESSION_REALTIME_PORT)
    private readonly realtime: SessionRealtimePort,
  ) {}

  /**
   * A participant sends an emoji reaction (FR-006). Rate-limited per identity per
   * window (429 on excess); persisted as a per-window aggregate increment; audited as
   * a window aggregate; pushed as a burst (the aggregate count only — no identity).
   */
  async react(
    meetingId: string,
    reaction: ReactionKindWire,
    sessionToken: string,
    correlationId: string,
  ): Promise<ReactionReceiptDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    const env = loadApiEnv();
    const now = Date.now();
    const windowMs = env.reactionWindowSec * 1000;
    const windowStartMs = Math.floor(now / windowMs) * windowMs;
    const windowStartedAt = new Date(windowStartMs);

    // Per-identity rate-limit (best-effort per-instance, FR-006). A second+ reaction
    // beyond the cap inside the same window → 429 REACTION_RATE_LIMITED.
    const bucketKey = `${principal.resolvedIdentityKey}:${reaction}:${windowStartMs}`;
    const sent = this.buckets.get(bucketKey) ?? 0;
    if (sent >= env.reactionMaxPerWindow) {
      throw rateLimited();
    }
    this.buckets.set(bucketKey, sent + 1);
    this.pruneBuckets(windowStartMs - windowMs);

    // Atomic aggregate upsert+increment on the @@unique window (no per-participant row).
    const window = await this.prisma.reactionWindow.upsert({
      where: {
        mediaSessionId_reaction_windowStartedAt: {
          mediaSessionId: session.id,
          reaction: reaction as ReactionKind,
          windowStartedAt,
        },
      },
      create: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        mediaSessionId: session.id,
        reaction: reaction as ReactionKind,
        windowStartedAt,
        count: 1,
      },
      update: { count: { increment: 1 } },
    });

    // Audited as a per-window AGGREGATE only (the running count) — never an identity.
    await this.audit.record(
      EngagementEvents.reactionWindowAggregated({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        reaction,
        count: window.count,
        correlationId,
      }),
    );

    // The whole room learns the burst — the AGGREGATE count only (no identity, FR-006).
    this.realtime.reactionBurst(meetingId, {
      meetingId,
      reaction,
      windowCount: window.count,
      windowStartedAt: windowStartedAt.toISOString(),
    });

    return {
      reaction,
      windowCount: window.count,
      windowStartedAt: windowStartedAt.toISOString(),
    };
  }

  // --- internals --------------------------------------------------------------

  /** Drop expired bucket keys so the in-memory map does not grow unbounded. */
  private pruneBuckets(beforeWindowStartMs: number): void {
    for (const key of this.buckets.keys()) {
      const windowStartMs = Number(key.slice(key.lastIndexOf(':') + 1));
      if (Number.isFinite(windowStartMs) && windowStartMs < beforeWindowStartMs) {
        this.buckets.delete(key);
      }
    }
  }

  private async requireSession(principal: ModerationPrincipal): Promise<MediaSession> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();
    const session = await this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
      orderBy: { startedAt: 'desc' },
    });
    if (session === null) throw notFound();
    return session;
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function rateLimited(): AppException {
  return new AppException(
    HttpStatus.TOO_MANY_REQUESTS,
    'REACTION_RATE_LIMITED',
    'You are sending reactions too quickly',
  );
}
