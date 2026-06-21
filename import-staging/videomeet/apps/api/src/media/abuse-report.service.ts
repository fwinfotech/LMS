import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  AbuseReport,
  AbuseReportState,
  MediaSession,
  PrismaClient,
  TenantClient,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ModerationEvents } from '../audit/moderation-events.js';
import type { MediaActor } from '../audit/media-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import type {
  AbuseCategory,
  AbuseReportItemDto,
  AbuseReportListDto,
  AbuseReportReceiptDto,
} from './dto/moderation.dto.js';
import {
  ModerationService,
  type ModerationPrincipal,
} from './moderation.service.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from './session-realtime.port.js';

/**
 * Feature 027 — abuse reporting (US3). Two planes:
 *
 *  - the @Public participant `file()` path: a connected participant files an
 *    append-only report via the RAW PrismaClient scoped by the session token's
 *    org claim (the 004/005 split). The report ROW is immutable evidence; the
 *    review state lives in append-only AbuseReportEvent rows. The free-text `note`
 *    is the ONLY PII field — stored as evidence, NEVER copied into the audit
 *    payload or the realtime delta (the typed builder omits it structurally,
 *    FR-006).
 *  - the @OrgScoped staff review path: list + review-state transitions through the
 *    request-scoped TenantPrismaService (passed in by the admin controller, the
 *    attendance precedent). A foreign org/id is NOT_FOUND by construction.
 */
@Injectable()
export class AbuseReportService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly moderation: ModerationService,
    @Inject(SESSION_REALTIME_PORT)
    private readonly realtime: SessionRealtimePort,
  ) {}

  // --- @Public participant file path -----------------------------------------

  /** A connected participant files an append-only abuse report (FR-005). */
  async file(
    sessionToken: string,
    meetingId: string,
    input: {
      category: AbuseCategory;
      reportedParticipantId?: string;
      note?: string;
    },
    correlationId: string,
  ): Promise<AbuseReportReceiptDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    // The reporter must be a participant of this room.
    const self = await this.prisma.participantMediaState.findUnique({
      where: {
        mediaSessionId_resolvedIdentityKey: {
          mediaSessionId: session.id,
          resolvedIdentityKey: principal.resolvedIdentityKey,
        },
      },
    });
    if (self === null) throw notFound();

    // Resolve the (optional) reported subject within this room only.
    let reportedResolvedIdentityKey: string | null = null;
    if (input.reportedParticipantId !== undefined) {
      const reported = await this.prisma.participantMediaState.findFirst({
        where: { id: input.reportedParticipantId, mediaSessionId: session.id },
      });
      if (reported === null) throw notFound();
      reportedResolvedIdentityKey = reported.resolvedIdentityKey;
    }

    const report = await this.prisma.$transaction(async (tx) => {
      const created = await tx.abuseReport.create({
        data: {
          organizationId: principal.organizationId,
          meetingId: principal.meetingId,
          mediaSessionId: session.id,
          reporterResolvedIdentityKey: principal.resolvedIdentityKey,
          reporterAccountId: principal.accountId,
          reporterGuestIdentityId: principal.guestIdentityId,
          reporterParticipantId: self.id,
          reportedParticipantId: input.reportedParticipantId ?? null,
          reportedResolvedIdentityKey,
          category: input.category,
          // The free-text note is stored as evidence (PII) — NEVER audited.
          note: input.note ?? null,
          reportState: 'OPEN',
          correlationId,
        },
      });
      // The FILED event opens the append-only review history (no previousState).
      await tx.abuseReportEvent.create({
        data: {
          organizationId: principal.organizationId,
          abuseReportId: created.id,
          actorAccountId: principal.accountId,
          previousState: null,
          newState: 'OPEN',
          correlationId,
        },
      });
      return created;
    });

    // The category rides the audit payload; the NOTE never does (FR-006).
    await this.audit.record(
      ModerationEvents.abuseReported({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        reportId: report.id,
        category: report.category,
        correlationId,
      }),
    );

    // Notify staff (STAFF room only) — ids + category, NEVER the note.
    this.realtime.abuseReported(meetingId, {
      meetingId,
      reportId: report.id,
      category: report.category,
      createdAt: report.createdAt.toISOString(),
    });

    return {
      reportId: report.id,
      category: report.category as AbuseCategory,
      reportState: report.reportState,
      createdAt: report.createdAt.toISOString(),
    };
  }

  // --- @OrgScoped staff review path ------------------------------------------

  /**
   * Staff lists abuse reports for the org (HOST own-scope by meeting). Reads via the
   * request-scoped tenant client (passed in by the admin controller).
   */
  async list(
    tenant: TenantClient,
    options: { meetingId?: string; hostScopeAccountId: string | null },
  ): Promise<AbuseReportListDto> {
    const meetingIds = await this.hostScopedMeetingIds(tenant, options.hostScopeAccountId);
    const reports = await tenant.abuseReport.findMany({
      where: {
        ...(options.meetingId !== undefined ? { meetingId: options.meetingId } : {}),
        ...(meetingIds !== null ? { meetingId: { in: meetingIds } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    // The report ROW is immutable evidence (the filed state); the CURRENT review
    // state is the latest append-only AbuseReportEvent.newState (FR-005).
    const items: AbuseReportItemDto[] = [];
    for (const report of reports) {
      items.push({ ...toItem(report), reportState: await this.currentState(tenant, report) });
    }
    return { reports: items };
  }

  /** The current review state = the latest event's newState (the row is the filed evidence). */
  private async currentState(
    tenant: TenantClient,
    report: AbuseReport,
  ): Promise<AbuseReportState> {
    const latest = await tenant.abuseReportEvent.findFirst({
      where: { abuseReportId: report.id },
      orderBy: { createdAt: 'desc' },
    });
    return latest?.newState ?? report.reportState;
  }

  /**
   * Staff transitions a report's review state (FR-005). REVIEW = OPEN→REVIEWING,
   * RESOLVE = →RESOLVED, DISMISS = →DISMISSED. The report ROW stays immutable: the
   * state lives in the denormalized column kept in sync by an APPEND-ONLY event in
   * the SAME transaction (the row's `reportState` is a convenience updated via the
   * tenant client; the authoritative trail is the event history). A foreign id is
   * NOT_FOUND by construction (tenant client).
   */
  async review(
    tenant: TenantClient,
    actor: RequestActor,
    reportId: string,
    decision: 'REVIEW' | 'RESOLVE' | 'DISMISS',
    hostScopeAccountId: string | null,
    correlationId: string,
  ): Promise<AbuseReportItemDto> {
    const report = await tenant.abuseReport.findFirst({ where: { id: reportId } });
    if (report === null) throw notFound();
    // HOST own-scope: the report's meeting must be hosted by this actor.
    if (hostScopeAccountId !== null) {
      const meeting = await tenant.meeting.findFirst({
        where: { id: report.meetingId, hostAccountId: hostScopeAccountId },
      });
      if (meeting === null) throw notFound();
    }

    const newState: AbuseReportState =
      decision === 'REVIEW' ? 'REVIEWING' : decision === 'RESOLVE' ? 'RESOLVED' : 'DISMISSED';
    // The CURRENT state is the latest event (the row is immutable filed evidence).
    const previousState = await this.currentState(tenant, report);

    // The abuse_report row carries a DB append-only trigger, so its state cannot be
    // re-written — the authoritative review state is the latest APPEND-ONLY event.
    // INSERT is permitted; the new event records the transition.
    await tenant.abuseReportEvent.create({
      data: {
        organizationId: report.organizationId,
        abuseReportId: report.id,
        actorAccountId: actor.accountId,
        previousState,
        newState,
        correlationId,
      },
    });

    const actorAudit: MediaActor = { actorType: 'ACCOUNT', actorAccountId: actor.accountId };
    await this.audit.record(
      (decision === 'REVIEW'
        ? ModerationEvents.abuseReviewStarted
        : decision === 'RESOLVE'
          ? ModerationEvents.abuseResolved
          : ModerationEvents.abuseDismissed)({
        organizationId: report.organizationId,
        actor: actorAudit,
        reportId: report.id,
        previousState,
        correlationId,
      }),
    );

    return { ...toItem(report), reportState: newState };
  }

  // --- internals ------------------------------------------------------------

  /** HOST own-scope: the meeting ids this host owns (null = org-wide, no filter). */
  private async hostScopedMeetingIds(
    tenant: TenantClient,
    hostScopeAccountId: string | null,
  ): Promise<string[] | null> {
    if (hostScopeAccountId === null) return null;
    const meetings = await tenant.meeting.findMany({
      where: { hostAccountId: hostScopeAccountId },
      select: { id: true },
    });
    return meetings.map((m) => m.id);
  }

  private async requireSession(
    principal: ModerationPrincipal,
  ): Promise<MediaSession> {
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

function toItem(report: AbuseReport): AbuseReportItemDto {
  return {
    reportId: report.id,
    meetingId: report.meetingId,
    category: report.category as AbuseReportItemDto['category'],
    reportState: report.reportState,
    reporterResolvedIdentityKey: report.reporterResolvedIdentityKey,
    reportedParticipantId: report.reportedParticipantId,
    note: report.note,
    createdAt: report.createdAt.toISOString(),
  };
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
