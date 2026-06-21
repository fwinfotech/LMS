import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  Prisma,
  type BreachIncident,
  type BreachNotification,
  type PrismaClient,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { BreachEvents } from '../audit/breach-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { BreachCohortService } from './breach-cohort.service.js';
import { BreachNotificationDispatcher } from './breach-notification.dispatcher.js';
import type {
  BreachIncidentDetailDto,
  BreachIncidentListDto,
  BreachIncidentSummaryDto,
  BreachNotificationDto,
  CreateBreachIncidentDto,
  ListBreachIncidentsQueryDto,
} from './dto/breach-incident.dto.js';

type IncidentWithNotifications = BreachIncident & {
  notifications: BreachNotification[];
};

/**
 * Feature 022 — the personal-data breach-notification lifecycle service (DPDP s.8(6)).
 * A SINGLETON (it is consumed by no request-scoped seam, and it consumes the singleton
 * dispatcher + cohort services) that uses the RAW Prisma client and scopes EVERY query by
 * `organizationId` explicitly — it CANNOT use the request-scoped TenantPrismaService.
 *
 * Lifecycle on a MUTABLE BreachIncident: OPEN → ASSESSED → NOTIFYING → NOTIFIED → CLOSED,
 * with a PII-free audit event for every transition. Safety invariants:
 *   NO-NOTIFY-BEFORE-ASSESS — notify() on an un-assessed (OPEN) incident throws 409
 *     BREACH_NOT_ASSESSED, dispatching NOTHING and writing NO ledger row (default-deny).
 *   IDEMPOTENT-DISPATCH — the dispatcher de-dupes every recipient (the
 *     BreachNotification.dedupeKey + 016 NotificationLog.dedupeKey guards); a re-fired
 *     notify produces no second send and no duplicate ledger row.
 *   TENANT-ISOLATED — every query carries organizationId; a foreign org/id is 404 (tenant
 *     isolation, indistinguishable from nonexistent).
 *   PII-FREE — audit payloads carry ids / reference / status / severity / class-labels /
 *     counts only (never the description body, recipient addresses, or a principal list).
 */
@Injectable()
export class BreachService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
    private readonly cohort: BreachCohortService,
    private readonly dispatcher: BreachNotificationDispatcher,
  ) {}

  // --- create (US1) -----------------------------------------------------------

  async create(
    organizationId: string,
    actor: RequestActor,
    dto: CreateBreachIncidentDto,
  ): Promise<BreachIncidentDetailDto> {
    const reference = await this.nextReference(organizationId);
    const created = await this.prisma.breachIncident.create({
      data: {
        organizationId,
        reference,
        description: dto.description,
        discoveredAt: new Date(dto.discoveredAt),
        affectedDataClasses: dto.affectedDataClasses ?? [],
        affectedMeetingIds: dto.affectedMeetingIds ?? [],
        affectedRecordingIds: dto.affectedRecordingIds ?? [],
        severity: dto.severity ?? 'MEDIUM',
        status: 'OPEN',
        openedByAccountId: actor.accountId,
        correlationId: actor.correlationId,
      },
    });

    await this.audit.record(
      BreachEvents.incidentOpened({
        organizationId,
        actorAccountId: actor.accountId,
        incidentId: created.id,
        reference: created.reference,
        status: created.status,
        severity: created.severity,
        dataClassLabels: created.affectedDataClasses,
        correlationId: actor.correlationId,
      }),
    );

    return this.loadDetail(organizationId, created.id);
  }

  // --- assess (US2) -----------------------------------------------------------

  async assess(
    organizationId: string,
    actor: RequestActor,
    id: string,
  ): Promise<BreachIncidentDetailDto> {
    const incident = await this.loadOr404(organizationId, id);
    if (incident.status !== 'OPEN' && incident.status !== 'ASSESSED') {
      throw this.invalidState(
        `Cannot assess a ${incident.status} incident`,
      );
    }

    const cohort = await this.cohort.derive({
      organizationId,
      affectedMeetingIds: incident.affectedMeetingIds,
      affectedRecordingIds: incident.affectedRecordingIds,
    });

    // GUARDED flip: OPEN → ASSESSED with the persisted cohort counts. Re-assessing an
    // already-ASSESSED incident refreshes the counts in place (idempotent — no NOTIFYING+
    // incident transitions here). The status update is permitted (incident is mutable).
    await this.prisma.breachIncident.updateMany({
      where: { id, organizationId, status: { in: ['OPEN', 'ASSESSED'] } },
      data: {
        status: 'ASSESSED',
        cohortAccountCount: cohort.accountCount,
        cohortGuestCount: cohort.guestCount,
      },
    });

    await this.audit.record(
      BreachEvents.assessed({
        organizationId,
        actorAccountId: actor.accountId,
        incidentId: id,
        reference: incident.reference,
        status: 'ASSESSED',
        cohortAccountCount: cohort.accountCount,
        cohortGuestCount: cohort.guestCount,
        correlationId: actor.correlationId,
      }),
    );

    return this.loadDetail(organizationId, id);
  }

  // --- notify (US3/US4) -------------------------------------------------------

  async notify(
    organizationId: string,
    actor: RequestActor,
    id: string,
  ): Promise<BreachIncidentDetailDto> {
    const incident = await this.loadOr404(organizationId, id);

    // NO-NOTIFY-BEFORE-ASSESS: an OPEN incident has no derived cohort — dispatching is
    // refused, NOTHING is sent, NO ledger row is written (default-deny, Article XII).
    if (incident.status === 'OPEN') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'BREACH_NOT_ASSESSED',
        'A breach incident must be ASSESSED before notices can be dispatched',
      );
    }
    if (incident.status === 'CLOSED') {
      throw this.invalidState('A closed incident cannot be notified');
    }

    const organizationName = await this.organizationName(organizationId);

    // Mark NOTIFYING (mutable lifecycle) so a crash mid-dispatch is observable; the
    // dispatcher itself is idempotent so a re-fire safely resumes.
    await this.prisma.breachIncident.updateMany({
      where: { id, organizationId, status: { in: ['ASSESSED', 'NOTIFYING', 'NOTIFIED'] } },
      data: { status: 'NOTIFYING' },
    });

    // Board notice (one synthetic recipient).
    const boardCounts = await this.dispatcher.dispatchBoard({
      organizationId,
      incidentId: id,
      reference: incident.reference,
      organizationName,
      boardAddress: this.env.breachBoardNoticeAddress,
      correlationId: actor.correlationId,
    });
    await this.prisma.breachIncident.updateMany({
      where: { id, organizationId },
      data: { boardNotifiedAt: new Date() },
    });
    await this.audit.record(
      BreachEvents.boardNotified({
        organizationId,
        actorAccountId: actor.accountId,
        incidentId: id,
        reference: incident.reference,
        status: 'NOTIFYING',
        recordedCount: boardCounts.recorded,
        dedupedCount: boardCounts.deduped,
        correlationId: actor.correlationId,
      }),
    );

    // Re-derive the cohort at dispatch time (a guest may have been erased since assess —
    // FR-009; the dispatcher additionally resolves-away an erased account/guest).
    const cohort = await this.cohort.derive({
      organizationId,
      affectedMeetingIds: incident.affectedMeetingIds,
      affectedRecordingIds: incident.affectedRecordingIds,
    });
    const principalCounts = await this.dispatcher.dispatchPrincipals({
      organizationId,
      incidentId: id,
      reference: incident.reference,
      organizationName,
      accountIds: cohort.accountIds,
      guestIds: cohort.guestIds,
      correlationId: actor.correlationId,
    });

    await this.prisma.breachIncident.updateMany({
      where: { id, organizationId },
      data: { status: 'NOTIFIED', principalsNotifiedAt: new Date() },
    });
    await this.audit.record(
      BreachEvents.principalsNotified({
        organizationId,
        actorAccountId: actor.accountId,
        incidentId: id,
        reference: incident.reference,
        status: 'NOTIFIED',
        recordedCount: principalCounts.recorded,
        dedupedCount: principalCounts.deduped,
        suppressedCount: principalCounts.suppressed,
        correlationId: actor.correlationId,
      }),
    );

    return this.loadDetail(organizationId, id);
  }

  // --- close (US5) ------------------------------------------------------------

  async close(
    organizationId: string,
    actor: RequestActor,
    id: string,
  ): Promise<BreachIncidentDetailDto> {
    const incident = await this.loadOr404(organizationId, id);
    if (incident.status === 'CLOSED') {
      return this.loadDetail(organizationId, id); // idempotent no-op
    }

    await this.prisma.breachIncident.updateMany({
      where: { id, organizationId, status: { not: 'CLOSED' } },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    await this.audit.record(
      BreachEvents.incidentClosed({
        organizationId,
        actorAccountId: actor.accountId,
        incidentId: id,
        reference: incident.reference,
        status: 'CLOSED',
        correlationId: actor.correlationId,
      }),
    );

    return this.loadDetail(organizationId, id);
  }

  // --- reads (US5) ------------------------------------------------------------

  async list(
    organizationId: string,
    query: ListBreachIncidentsQueryDto,
  ): Promise<BreachIncidentListDto> {
    const where: Prisma.BreachIncidentWhereInput = {
      organizationId,
      ...(query.status !== undefined ? { status: query.status } : {}),
    };
    const rows = await this.prisma.breachIncident.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
    return { items: rows.map((row) => this.toSummary(row)) };
  }

  async get(
    organizationId: string,
    id: string,
  ): Promise<BreachIncidentDetailDto> {
    await this.loadOr404(organizationId, id);
    return this.loadDetail(organizationId, id);
  }

  // --- helpers ----------------------------------------------------------------

  /** Allocate the next per-org human reference `BR-YYYY-NNNN` (collision → P2002 retry). */
  private async nextReference(organizationId: string): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `BR-${year}-`;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const count = await this.prisma.breachIncident.count({
        where: { organizationId, reference: { startsWith: prefix } },
      });
      const candidate = `${prefix}${String(count + 1 + attempt).padStart(4, '0')}`;
      const clash = await this.prisma.breachIncident.findFirst({
        where: { organizationId, reference: candidate },
        select: { id: true },
      });
      if (clash === null) return candidate;
    }
    // Extremely unlikely fallthrough — fall back to a unique-by-construction suffix.
    return `${prefix}${Date.now().toString().slice(-6)}`;
  }

  private async organizationName(organizationId: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    });
    return org?.name ?? '';
  }

  private async loadOr404(
    organizationId: string,
    id: string,
  ): Promise<IncidentWithNotifications> {
    const row = await this.prisma.breachIncident.findFirst({
      where: { id, organizationId },
      include: { notifications: { orderBy: { createdAt: 'asc' } } },
    });
    if (row === null) throw this.notFound();
    return row;
  }

  private async loadDetail(
    organizationId: string,
    id: string,
  ): Promise<BreachIncidentDetailDto> {
    const row = await this.loadOr404(organizationId, id);
    return this.toDetail(row);
  }

  private toSummary(row: BreachIncident): BreachIncidentSummaryDto {
    return {
      id: row.id,
      reference: row.reference,
      severity: row.severity,
      status: row.status,
      cohortAccountCount: row.cohortAccountCount,
      cohortGuestCount: row.cohortGuestCount,
      discoveredAt: row.discoveredAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  private toDetail(row: IncidentWithNotifications): BreachIncidentDetailDto {
    return {
      id: row.id,
      reference: row.reference,
      description: row.description,
      severity: row.severity,
      status: row.status,
      affectedDataClasses: row.affectedDataClasses,
      affectedMeetingIds: row.affectedMeetingIds,
      affectedRecordingIds: row.affectedRecordingIds,
      cohortAccountCount: row.cohortAccountCount,
      cohortGuestCount: row.cohortGuestCount,
      discoveredAt: row.discoveredAt.toISOString(),
      boardNotifiedAt: row.boardNotifiedAt?.toISOString() ?? null,
      principalsNotifiedAt: row.principalsNotifiedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      notifications: row.notifications.map((n) => this.toNotification(n)),
    };
  }

  private toNotification(n: BreachNotification): BreachNotificationDto {
    return {
      id: n.id,
      audience: n.audience,
      recipientKind: n.recipientKind,
      notificationLogId: n.notificationLogId,
      status: n.status,
      reason: n.reason,
      createdAt: n.createdAt.toISOString(),
    };
  }

  private invalidState(message: string): AppException {
    return new AppException(
      HttpStatus.CONFLICT,
      'BREACH_INVALID_STATE',
      message,
    );
  }

  private notFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'BREACH_INCIDENT_NOT_FOUND',
      'Breach incident not found',
    );
  }
}
