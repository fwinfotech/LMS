import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type {
  JoinLink,
  Meeting,
  MeetingOccurrence,
  Prisma,
  PrismaClient,
  RecurrenceRule,
  ReminderScheduleEntry,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { MeetingEvents } from '../audit/meeting-events.js';
import { AppException } from '../common/app.exception.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import type { RequestActor } from '../common/request-actor.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  CreateMeetingRequestDto,
  CreateMeetingResponseDto,
  ListMeetingsQueryDto,
  MeetingResponseDto,
  MeetingSummaryDto,
  RescheduleMeetingRequestDto,
  RescheduleMeetingResponseDto,
  UpdateMeetingRequestDto,
} from './dto/meetings.dto.js';
import {
  MEETING_TEMPLATE_PORT,
  type MeetingTemplatePort,
} from './meeting-template.port.js';
import {
  toJoinLinkDto,
  toMeetingDto,
  toMeetingSummaryDto,
  toOccurrenceDto,
} from './meetings.mappers.js';
import { JoinLinksService } from './join-links.service.js';
import {
  NOTIFICATION_PORT,
  type NotificationPort,
} from './notification.port.js';
import {
  PLAN_LIMITS_PORT,
  type PlanLimitsPort,
} from './plan-limits.port.js';
import { RecurrenceService, type RecurrenceSpec } from './recurrence.service.js';
import { RemindersService } from './reminders.service.js';
import { isValidIanaTimezone } from './timezone.util.js';
import { IntegrationEventBus } from '../integrations/integration-event-bus.js';

const ROLES_ORG_WIDE = new Set(['OWNER', 'ADMIN', 'AUDITOR']);

type ReminderRow = ReminderScheduleEntry;

/**
 * T024/T026/T037/T058/T059/T064/T085 — meeting lifecycle orchestration
 * (server-authoritative, Article X). Creation validates → checks plan limits
 * (PlanLimitsPort) → resolves the template snapshot (MeetingTemplatePort) →
 * persists Meeting + occurrence(s) → issues host/participant join links →
 * schedules reminders → audits, all in one transaction. HOST/ASSISTANT see
 * only own/delegated meetings (data-access filter, R5); the Assistant's
 * delegated-scheduling gate is enforced HERE, not at the guard (R5).
 */
@Injectable({ scope: Scope.REQUEST })
export class MeetingsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    private readonly recurrence: RecurrenceService,
    private readonly joinLinks: JoinLinksService,
    private readonly reminders: RemindersService,
    @Inject(PLAN_LIMITS_PORT) private readonly planLimits: PlanLimitsPort,
    @Inject(MEETING_TEMPLATE_PORT)
    private readonly templates: MeetingTemplatePort,
    @Inject(NOTIFICATION_PORT)
    private readonly notifications: NotificationPort,
    // Feature 019 (T037): the in-process fan-out seam. Fed at the create/update/cancel
    // points alongside the existing audit emit (best-effort — a webhook/calendar failure
    // never blocks the meeting action). meetings.service is otherwise UNCHANGED.
    private readonly integrationEvents: IntegrationEventBus,
  ) {}

  /**
   * Feature 019 — fan a meeting-lifecycle event (+ the matching webhook event) out
   * to the IntegrationEventBus after the meeting transaction has committed. Pure of
   * content (ids only); best-effort (the bus swallows handler errors).
   */
  private async fanMeetingLifecycle(
    action: 'created' | 'updated' | 'cancelled',
    p: { organizationId: string; meetingId: string; correlationId: string },
  ): Promise<void> {
    await this.integrationEvents.emit({
      kind: 'meeting-lifecycle',
      action,
      organizationId: p.organizationId,
      meetingId: p.meetingId,
      correlationId: p.correlationId,
    });
    await this.integrationEvents.emit({
      kind: 'webhook',
      type: `meeting.${action}`,
      organizationId: p.organizationId,
      occurredAt: new Date(),
      data: { id: p.meetingId, meetingId: p.meetingId },
    });
  }

  // --- Create ---------------------------------------------------------------

  async create(
    actor: RequestActor,
    dto: CreateMeetingRequestDto,
  ): Promise<CreateMeetingResponseDto> {
    const orgId = this.tenantPrisma.organizationId;
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
    });
    if (org === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }

    const timezone = dto.timezone ?? org.defaultTimezone;
    if (!isValidIanaTimezone(timezone)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'INVALID_TIMEZONE',
        `Not a valid IANA timezone: ${timezone}`,
      );
    }
    if (dto.durationMinutes <= 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DURATION',
        'durationMinutes must be positive',
      );
    }

    // Delegation gate (R5): resolve the effective host + verify the Assistant.
    const hostAccountId = await this.resolveHostAndAuthorize(
      actor,
      dto.hostAccountId ?? null,
      orgId,
      'create',
    );

    // Plan-limit enforcement (FR-039, C4) — configured caps refuse; unset proceeds.
    await this.enforcePlanLimits(orgId, dto.durationMinutes);

    // Template snapshot (FR-030/FR-031).
    const resolved = await this.templates.resolve(orgId, dto.templateId ?? null);
    const reminderOffsets =
      dto.reminderOffsetsMinutes ??
      resolved.reminderOffsetsMinutes ??
      this.reminders.defaultOffsets();

    // Compute the occurrence schedule per type.
    const now = new Date();
    let recurrenceSpec: RecurrenceSpec | null = null;
    let rruleString: string | null = null;
    let occurrencePlan: { startsAt: Date; originalStartsAt: Date; sequence: number }[];

    if (dto.type === 'INSTANT') {
      occurrencePlan = [
        { startsAt: now, originalStartsAt: now, sequence: 0 },
      ];
    } else if (dto.type === 'SCHEDULED') {
      if (dto.startsAt === undefined) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'startsAt is required for a SCHEDULED meeting',
        );
      }
      const startsAt = new Date(dto.startsAt);
      if (startsAt.getTime() <= now.getTime()) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'MEETING_START_IN_PAST',
          'startsAt is in the past — use an instant meeting instead',
        );
      }
      occurrencePlan = [
        { startsAt, originalStartsAt: startsAt, sequence: 0 },
      ];
    } else {
      // RECURRING
      if (dto.recurrence === undefined || dto.firstStartLocal === undefined) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'recurrence and firstStartLocal are required for a RECURRING meeting',
        );
      }
      recurrenceSpec = this.toRecurrenceSpec(dto.recurrence);
      const firstStart = this.recurrence.wallClockToUtc(
        dto.firstStartLocal,
        timezone,
      );
      if (firstStart.getTime() <= now.getTime()) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'MEETING_START_IN_PAST',
          'The first occurrence is in the past',
        );
      }
      rruleString = this.recurrence.buildRruleString(
        recurrenceSpec,
        dto.firstStartLocal,
      );
      const horizonEnd = this.horizonEnd(now);
      occurrencePlan = this.recurrence.expand(
        recurrenceSpec,
        dto.firstStartLocal,
        timezone,
        firstStart,
        horizonEnd,
      );
    }

    const isInstant = dto.type === 'INSTANT';

    const result = await this.prisma.$transaction(async (tx) => {
      const meeting = await tx.meeting.create({
        data: {
          organizationId: orgId,
          type: dto.type,
          status: isInstant ? 'STARTED' : 'SCHEDULED',
          title: dto.title,
          timezone,
          durationMinutes: dto.durationMinutes,
          hostAccountId,
          createdByAccountId: actor.accountId,
          admissionPolicy: resolved.admissionPolicy,
          recordingDefault: resolved.recordingDefault,
          layoutMode: resolved.layoutMode,
          templateId: dto.templateId ?? null,
          appliedTemplateConfig:
            resolved as unknown as Prisma.InputJsonValue,
          requiredSteps: resolved.requiredSteps,
          startedAt: isInstant ? now : null,
        },
      });

      let recurrenceRow: RecurrenceRule | null = null;
      if (recurrenceSpec !== null && rruleString !== null) {
        recurrenceRow = await tx.recurrenceRule.create({
          data: {
            organizationId: orgId,
            meetingId: meeting.id,
            rrule: rruleString,
            freq: recurrenceSpec.freq,
            interval: recurrenceSpec.interval,
            byWeekday: recurrenceSpec.byWeekday,
            count: recurrenceSpec.count,
            until: recurrenceSpec.until,
            materializedTo: this.horizonEnd(now),
          },
        });
      }

      // Materialize occurrences.
      const occurrences: MeetingOccurrence[] = [];
      for (const plan of occurrencePlan) {
        const occ = await tx.meetingOccurrence.create({
          data: {
            organizationId: orgId,
            meetingId: meeting.id,
            startsAt: plan.startsAt,
            durationMinutes: dto.durationMinutes,
            timezone,
            sequence: plan.sequence,
            originalStartsAt: plan.originalStartsAt,
            status: isInstant ? 'STARTED' : 'SCHEDULED',
            startedAt: isInstant ? now : null,
          },
        });
        occurrences.push(occ);
      }

      await this.audit.record(
        MeetingEvents.meetingCreated({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          meetingId: meeting.id,
          type: meeting.type,
          title: meeting.title,
          timezone: meeting.timezone,
          hostAccountId: meeting.hostAccountId,
          templateId: meeting.templateId,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      if (isInstant) {
        await this.audit.record(
          MeetingEvents.meetingStarted({
            organizationId: orgId,
            actorAccountId: actor.accountId,
            meetingId: meeting.id,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }

      // Join links + reminders.
      const issuedLinks: { link: JoinLink; url: string }[] = [];
      const isRecurring = dto.type === 'RECURRING';
      for (const occ of occurrences) {
        // For recurring: per-occurrence-scoped links (FR-021). For
        // instant/scheduled (single occurrence): also per-occurrence so the
        // window is precise; meeting-level fallback not needed.
        const scopeOcc = occ;
        for (const role of ['HOST', 'PARTICIPANT'] as const) {
          const issued = await this.joinLinks.issue(tx, {
            organizationId: orgId,
            meeting,
            occurrence: scopeOcc,
            role,
            createdByAccountId: actor.accountId,
          });
          issuedLinks.push(issued);
          await this.audit.record(
            MeetingEvents.joinLinkIssued({
              organizationId: orgId,
              actorAccountId: actor.accountId,
              joinLinkId: issued.link.id,
              role,
              scope: 'occurrence',
              occurrenceId: occ.id,
              validUntil: issued.link.validUntil,
              correlationId: actor.correlationId,
            }),
            tx,
          );
        }
        await this.reminders.scheduleForOccurrence(
          tx,
          occ,
          reminderOffsets,
          {
            actorAccountId: actor.accountId,
            organizationId: orgId,
            correlationId: actor.correlationId,
          },
        );
        // unused marker to satisfy noUnusedLocals if isRecurring not otherwise read
        void isRecurring;
      }

      return { meeting, recurrenceRow, occurrences, issuedLinks };
    });

    // Non-blocking host-overlap conflicts (C5).
    const conflicts = await this.computeConflicts(
      orgId,
      hostAccountId,
      result.meeting.id,
      result.occurrences,
    );

    // Feature 019 (T037): fan out the created lifecycle (calendar reconcile + webhook).
    await this.fanMeetingLifecycle('created', {
      organizationId: orgId,
      meetingId: result.meeting.id,
      correlationId: actor.correlationId,
    });

    return {
      meeting: toMeetingDto(result.meeting, result.recurrenceRow),
      occurrences: result.occurrences.map(toOccurrenceDto),
      joinLinks: result.issuedLinks.map(({ link, url }) =>
        toJoinLinkDto(link, url),
      ),
      conflicts,
    };
  }

  // --- Read / list ----------------------------------------------------------

  async get(actor: RequestActor, meetingId: string): Promise<MeetingResponseDto> {
    const meeting = await this.findVisibleMeeting(actor, meetingId);
    const recurrence = await this.tenantPrisma.tenant.recurrenceRule.findUnique({
      where: { meetingId: meeting.id },
    });
    return { meeting: toMeetingDto(meeting, recurrence) };
  }

  async list(
    actor: RequestActor,
    query: ListMeetingsQueryDto,
  ): Promise<Page<MeetingSummaryDto>> {
    const limit = pageLimit(query.limit);
    const where: Prisma.MeetingWhereInput = {
      ...this.ownScopeFilter(actor),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.hostAccountId !== undefined && this.isOrgWide(actor)
        ? { hostAccountId: query.hostAccountId }
        : {}),
    };
    const meetings = await this.tenantPrisma.tenant.meeting.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });

    const page = buildPage(meetings, limit, (m) => m);
    const summaries: MeetingSummaryDto[] = [];
    for (const meeting of page.items) {
      const next = await this.tenantPrisma.tenant.meetingOccurrence.findFirst({
        where: {
          meetingId: meeting.id,
          status: { in: ['SCHEDULED', 'STARTED'] },
          ...(query.from !== undefined
            ? { startsAt: { gte: new Date(query.from) } }
            : {}),
          ...(query.to !== undefined
            ? { startsAt: { lte: new Date(query.to) } }
            : {}),
        },
        orderBy: { startsAt: 'asc' },
      });
      summaries.push(toMeetingSummaryDto(meeting, next?.startsAt ?? null));
    }
    return { items: summaries, nextCursor: page.nextCursor };
  }

  // --- Lifecycle: start / end ----------------------------------------------

  async start(actor: RequestActor, meetingId: string): Promise<MeetingResponseDto> {
    const meeting = await this.findMeetingForMutation(actor, meetingId);
    if (meeting.status !== 'SCHEDULED') {
      throw this.invalidState();
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const m = await tx.meeting.update({
        where: { id: meeting.id },
        data: { status: 'STARTED', startedAt: now },
      });
      await this.audit.record(
        MeetingEvents.meetingStarted({
          organizationId: meeting.organizationId,
          actorAccountId: actor.accountId,
          meetingId: meeting.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return m;
    });
    return { meeting: toMeetingDto(updated, null) };
  }

  async end(actor: RequestActor, meetingId: string): Promise<MeetingResponseDto> {
    const meeting = await this.findMeetingForMutation(actor, meetingId);
    if (meeting.status !== 'STARTED') {
      throw this.invalidState();
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const m = await tx.meeting.update({
        where: { id: meeting.id },
        data: { status: 'ENDED', endedAt: now },
      });
      await this.audit.record(
        MeetingEvents.meetingEnded({
          organizationId: meeting.organizationId,
          actorAccountId: actor.accountId,
          meetingId: meeting.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return m;
    });
    return { meeting: toMeetingDto(updated, null) };
  }

  // --- Update (non-temporal metadata) --------------------------------------

  async update(
    actor: RequestActor,
    meetingId: string,
    dto: UpdateMeetingRequestDto,
  ): Promise<MeetingResponseDto> {
    const meeting = await this.findMeetingForMutation(actor, meetingId);
    if (meeting.status === 'CANCELLED' || meeting.status === 'ENDED') {
      throw this.invalidState();
    }
    if (dto.durationMinutes !== undefined && dto.durationMinutes <= 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DURATION',
        'durationMinutes must be positive',
      );
    }

    const changed: Record<string, unknown> = {};
    const oldValue: Record<string, unknown> = {};
    const data: Prisma.MeetingUpdateInput = {};
    if (dto.title !== undefined && dto.title !== meeting.title) {
      oldValue['title'] = meeting.title;
      changed['title'] = dto.title;
      data.title = dto.title;
    }
    if (
      dto.durationMinutes !== undefined &&
      dto.durationMinutes !== meeting.durationMinutes
    ) {
      oldValue['durationMinutes'] = meeting.durationMinutes;
      changed['durationMinutes'] = dto.durationMinutes;
      data.durationMinutes = dto.durationMinutes;
    }
    if (
      dto.admissionPolicy !== undefined &&
      dto.admissionPolicy !== meeting.admissionPolicy
    ) {
      oldValue['admissionPolicy'] = meeting.admissionPolicy;
      changed['admissionPolicy'] = dto.admissionPolicy;
      data.admissionPolicy = dto.admissionPolicy;
    }
    if (
      dto.recordingDefault !== undefined &&
      dto.recordingDefault !== meeting.recordingDefault
    ) {
      oldValue['recordingDefault'] = meeting.recordingDefault;
      changed['recordingDefault'] = dto.recordingDefault;
      data.recordingDefault = dto.recordingDefault;
    }
    if (dto.layoutMode !== undefined && dto.layoutMode !== meeting.layoutMode) {
      oldValue['layoutMode'] = meeting.layoutMode;
      changed['layoutMode'] = dto.layoutMode;
      data.layoutMode = dto.layoutMode;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const m =
        Object.keys(data).length > 0
          ? await tx.meeting.update({ where: { id: meeting.id }, data })
          : meeting;

      // Reminder offset change recomputes future PENDING reminders.
      if (dto.reminderOffsetsMinutes !== undefined) {
        oldValue['reminderOffsetsMinutes'] = 'previous';
        changed['reminderOffsetsMinutes'] = dto.reminderOffsetsMinutes;
        const upcoming = await tx.meetingOccurrence.findMany({
          where: { meetingId: meeting.id, status: 'SCHEDULED' },
        });
        for (const occ of upcoming) {
          await this.reminders.scheduleForOccurrence(
            tx,
            occ,
            dto.reminderOffsetsMinutes,
            {
              actorAccountId: actor.accountId,
              organizationId: meeting.organizationId,
              correlationId: actor.correlationId,
            },
          );
        }
      }

      if (Object.keys(changed).length > 0) {
        await this.audit.record(
          MeetingEvents.meetingUpdated({
            organizationId: meeting.organizationId,
            actorAccountId: actor.accountId,
            meetingId: meeting.id,
            oldValue,
            newValue: changed,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }
      return m;
    });

    const recurrence = await this.tenantPrisma.tenant.recurrenceRule.findUnique({
      where: { meetingId: meeting.id },
    });
    // Feature 019 (T037): fan out the updated lifecycle (calendar reconcile + webhook).
    await this.fanMeetingLifecycle('updated', {
      organizationId: meeting.organizationId,
      meetingId: meeting.id,
      correlationId: actor.correlationId,
    });
    return { meeting: toMeetingDto(updated, recurrence) };
  }

  // --- Reschedule (non-recurring) ------------------------------------------

  async reschedule(
    actor: RequestActor,
    meetingId: string,
    dto: RescheduleMeetingRequestDto,
  ): Promise<RescheduleMeetingResponseDto> {
    const meeting = await this.findMeetingForMutation(actor, meetingId);
    if (meeting.status === 'CANCELLED' || meeting.status === 'ENDED') {
      throw this.invalidState();
    }
    if (meeting.type === 'RECURRING') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_MEETING_STATE',
        'Use the series endpoint to reschedule a recurring meeting',
      );
    }
    const newStart = new Date(dto.startsAt);
    if (newStart.getTime() <= Date.now()) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'MEETING_START_IN_PAST',
        'The new start is in the past',
      );
    }

    const occurrence = await this.tenantPrisma.tenant.meetingOccurrence.findFirst(
      { where: { meetingId: meeting.id }, orderBy: { sequence: 'asc' } },
    );
    if (occurrence === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    const oldStart = occurrence.startsAt;
    const duration = dto.durationMinutes ?? occurrence.durationMinutes;

    const updated = await this.prisma.$transaction(async (tx) => {
      const occ = await tx.meetingOccurrence.update({
        where: { id: occurrence.id },
        data: { startsAt: newStart, durationMinutes: duration },
      });
      // Existing links stay valid (FR-023, US4-AS3) but their window moves.
      const { validFrom, validUntil } = this.joinLinks.computeWindow(
        newStart,
        duration,
      );
      await tx.joinLink.updateMany({
        where: { occurrenceId: occurrence.id, revokedAt: null },
        data: { validFrom, validUntil },
      });
      if (dto.durationMinutes !== undefined) {
        await tx.meeting.update({
          where: { id: meeting.id },
          data: { durationMinutes: duration },
        });
      }
      // Recompute pending reminders for the new start (FR-037).
      await this.reminders.recompute(tx, occ, {
        actorAccountId: actor.accountId,
        organizationId: meeting.organizationId,
        correlationId: actor.correlationId,
      });
      await this.audit.record(
        MeetingEvents.meetingRescheduled({
          organizationId: meeting.organizationId,
          actorAccountId: actor.accountId,
          meetingId: meeting.id,
          oldStartsAt: oldStart,
          newStartsAt: newStart,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return occ;
    });

    const fresh = await this.prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });

    // Feature 016: deliver the reschedule NOTICE (the schedule invalidation is 002's,
    // already done above). Delivery is its own concern, fired after the committed tx;
    // idempotent (dedupe-keyed) so a retried request does not double-send.
    await this.notifications.meetingRescheduled({
      organizationId: meeting.organizationId,
      meetingId: meeting.id,
      occurrenceId: updated.id,
      oldStartsAt: oldStart,
      newStartsAt: newStart,
      correlationId: actor.correlationId,
    });

    return {
      meeting: toMeetingDto(fresh, null),
      occurrence: toOccurrenceDto(updated),
    };
  }

  // --- Cancel (whole meeting) ----------------------------------------------

  async cancel(
    actor: RequestActor,
    meetingId: string,
  ): Promise<MeetingResponseDto> {
    const meeting = await this.findMeetingForMutation(actor, meetingId);
    if (meeting.status === 'CANCELLED' || meeting.status === 'ENDED') {
      throw this.invalidState();
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const m = await tx.meeting.update({
        where: { id: meeting.id },
        data: { status: 'CANCELLED', cancelledAt: now },
      });
      // Cancel future occurrences (retain past as historical records).
      const futureOccurrences = await tx.meetingOccurrence.findMany({
        where: {
          meetingId: meeting.id,
          status: { in: ['SCHEDULED', 'STARTED'] },
        },
      });
      for (const occ of futureOccurrences) {
        await tx.meetingOccurrence.update({
          where: { id: occ.id },
          data: { status: 'CANCELLED', cancelledAt: now },
        });
        await this.audit.record(
          MeetingEvents.occurrenceCancelled({
            organizationId: meeting.organizationId,
            actorAccountId: actor.accountId,
            occurrenceId: occ.id,
            oldStatus: occ.status,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }
      // Revoke ALL the meeting's live links immediately (FR-023, SC-006).
      const liveLinks = await tx.joinLink.findMany({
        where: { meetingId: meeting.id, revokedAt: null },
      });
      for (const link of liveLinks) {
        await tx.joinLink.update({
          where: { id: link.id },
          data: { revokedAt: now },
        });
        await this.audit.record(
          MeetingEvents.joinLinkRevoked({
            organizationId: meeting.organizationId,
            actorAccountId: actor.accountId,
            joinLinkId: link.id,
            revokedAt: now,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }
      // Cancel pending reminders (FR-037).
      await this.reminders.cancelPendingForMeeting(tx, meeting.id, {
        actorAccountId: actor.accountId,
        organizationId: meeting.organizationId,
        correlationId: actor.correlationId,
      });
      await this.audit.record(
        MeetingEvents.meetingCancelled({
          organizationId: meeting.organizationId,
          actorAccountId: actor.accountId,
          meetingId: meeting.id,
          oldStatus: meeting.status,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return m;
    });

    // Feature 016: deliver the cancellation NOTICE (the pending-reminder invalidation
    // is 002's, done in-tx above). One notice per meeting cancellation, dedupe-keyed —
    // cancel twice → one notice. An already-FIRED reminder is not unsent (it left), but
    // the cancellation notice still goes out (SC-004). Fired after the committed tx.
    const earliest = await this.prisma.meetingOccurrence.findFirst({
      where: { meetingId: meeting.id },
      orderBy: { sequence: 'asc' },
    });
    if (earliest !== null) {
      await this.notifications.meetingCancelled({
        organizationId: meeting.organizationId,
        meetingId: meeting.id,
        occurrenceId: earliest.id,
        startsAt: earliest.startsAt,
        correlationId: actor.correlationId,
      });
    }

    // Feature 019 (T037): fan out the cancelled lifecycle (calendar removeMeeting + webhook).
    await this.fanMeetingLifecycle('cancelled', {
      organizationId: meeting.organizationId,
      meetingId: meeting.id,
      correlationId: actor.correlationId,
    });

    return { meeting: toMeetingDto(updated, null) };
  }

  // --- Member join-link operations (T050) ----------------------------------

  async issueJoinLink(
    actor: RequestActor,
    meetingId: string,
    role: 'HOST' | 'PARTICIPANT',
    occurrenceId: string | undefined,
  ): Promise<{ joinLink: JoinLink; url: string }> {
    const meeting = await this.findMeetingForMutation(actor, meetingId);
    if (meeting.status === 'CANCELLED' || meeting.status === 'ENDED') {
      throw this.invalidState();
    }
    let occurrence: MeetingOccurrence | null = null;
    if (occurrenceId !== undefined) {
      occurrence = await this.tenantPrisma.tenant.meetingOccurrence.findFirst({
        where: { id: occurrenceId, meetingId },
      });
      if (occurrence === null) {
        throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
      }
      if (
        occurrence.status === 'CANCELLED' ||
        occurrence.status === 'SKIPPED' ||
        occurrence.status === 'ENDED'
      ) {
        throw this.invalidState();
      }
    } else {
      // Default to the meeting's earliest scheduled occurrence for a precise window.
      occurrence = await this.tenantPrisma.tenant.meetingOccurrence.findFirst({
        where: { meetingId, status: { in: ['SCHEDULED', 'STARTED'] } },
        orderBy: { startsAt: 'asc' },
      });
    }

    const issued = await this.prisma.$transaction(async (tx) => {
      const result = await this.joinLinks.issue(tx, {
        organizationId: meeting.organizationId,
        meeting,
        occurrence,
        role,
        createdByAccountId: actor.accountId,
      });
      await this.audit.record(
        MeetingEvents.joinLinkIssued({
          organizationId: meeting.organizationId,
          actorAccountId: actor.accountId,
          joinLinkId: result.link.id,
          role,
          scope: occurrence !== null ? 'occurrence' : 'meeting',
          occurrenceId: occurrence?.id ?? null,
          validUntil: result.link.validUntil,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return result;
    });
    return { joinLink: issued.link, url: issued.url };
  }

  async listJoinLinks(
    actor: RequestActor,
    meetingId: string,
  ): Promise<JoinLink[]> {
    await this.findVisibleMeeting(actor, meetingId);
    return this.tenantPrisma.tenant.joinLink.findMany({
      where: { meetingId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeJoinLink(
    actor: RequestActor,
    meetingId: string,
    linkId: string,
  ): Promise<void> {
    const meeting = await this.findMeetingForMutation(actor, meetingId);
    const link = await this.tenantPrisma.tenant.joinLink.findFirst({
      where: { id: linkId, meetingId },
    });
    if (link === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.joinLinks.revokeById(tx, meeting.organizationId, linkId);
      await this.audit.record(
        MeetingEvents.joinLinkRevoked({
          organizationId: meeting.organizationId,
          actorAccountId: actor.accountId,
          joinLinkId: linkId,
          revokedAt: now,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }

  // --- Reminder read (T077) ------------------------------------------------

  async listReminders(
    actor: RequestActor,
    meetingId: string,
    query: {
      occurrenceId?: string | undefined;
      state?: 'PENDING' | 'FIRED' | 'CANCELLED' | 'SKIPPED' | undefined;
      limit?: number | undefined;
      cursor?: string | undefined;
    },
  ): Promise<Page<ReminderRow>> {
    await this.findVisibleMeeting(actor, meetingId);
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.reminderScheduleEntry.findMany({
      where: {
        meetingId,
        ...(query.occurrenceId !== undefined
          ? { occurrenceId: query.occurrenceId }
          : {}),
        ...(query.state !== undefined ? { state: query.state } : {}),
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    return buildPage(rows, limit, (r) => r);
  }

  // --- Shared helpers (used by occurrences.service too) ---------------------

  /** Find a meeting visible to the actor (HOST/ASSISTANT own/delegated scope). */
  async findVisibleMeeting(
    actor: RequestActor,
    meetingId: string,
  ): Promise<Meeting> {
    const meeting = await this.tenantPrisma.tenant.meeting.findUnique({
      where: { id: meetingId },
    });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    if (!(await this.canSeeMeeting(actor, meeting))) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    return meeting;
  }

  /**
   * Load a meeting for a MUTATION: tenant-scoped (cross-org → 404), then
   * authorize (HOST own; ASSISTANT via live delegation else 403
   * DELEGATION_REQUIRED, audited; Owner/Admin org-wide).
   */
  async findMeetingForMutation(
    actor: RequestActor,
    meetingId: string,
  ): Promise<Meeting> {
    const meeting = await this.tenantPrisma.tenant.meeting.findUnique({
      where: { id: meetingId },
    });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    await this.authorizeMutation(actor, meeting);
    return meeting;
  }

  /**
   * For mutations: confirm the actor may act on this meeting. Owner/Admin act
   * org-wide; HOST acts on own; ASSISTANT acts only via a live delegation for
   * the meeting's host (else 403 DELEGATION_REQUIRED, audited).
   */
  async authorizeMutation(actor: RequestActor, meeting: Meeting): Promise<void> {
    const role = actor.membership?.role;
    if (role === undefined) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    if (ROLES_ORG_WIDE.has(role)) return;
    if (role === 'HOST') {
      if (meeting.hostAccountId !== actor.accountId) {
        throw new AppException(
          HttpStatus.NOT_FOUND,
          'NOT_FOUND',
          'Resource not found',
        );
      }
      return;
    }
    if (role === 'ASSISTANT') {
      if (meeting.hostAccountId === actor.accountId) return;
      const live = await this.findLiveDelegation(
        meeting.organizationId,
        meeting.hostAccountId,
        actor.accountId,
      );
      if (live === null) {
        await this.audit.record(
          IdentityEvents.accessDenied({
            actorAccountId: actor.accountId,
            organizationId: meeting.organizationId,
            attempted: 'meeting:mutate',
            reason: 'delegation_required',
            targetType: 'Meeting',
            targetId: meeting.id,
            correlationId: actor.correlationId,
          }),
        );
        throw new AppException(
          HttpStatus.FORBIDDEN,
          'DELEGATION_REQUIRED',
          'A live delegation is required to act for this host',
        );
      }
      return;
    }
    // Any other role reaching here lacks visibility.
    throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
  }

  horizonEnd(now: Date): Date {
    return new Date(
      now.getTime() + this.env.meetingsMaterializeHorizonDays * 86_400_000,
    );
  }

  toRecurrenceSpec(input: {
    freq: 'DAILY' | 'WEEKLY' | 'MONTHLY';
    interval?: number;
    byWeekday?: number[];
    count?: number;
    until?: string;
  }): RecurrenceSpec {
    return {
      freq: input.freq,
      interval: input.interval ?? 1,
      byWeekday: input.byWeekday ?? [],
      count: input.count ?? null,
      until: input.until !== undefined ? new Date(input.until) : null,
    };
  }

  private async resolveHostAndAuthorize(
    actor: RequestActor,
    requestedHostAccountId: string | null,
    orgId: string,
    attempted: string,
  ): Promise<string> {
    const role = actor.membership?.role;
    const hostAccountId = requestedHostAccountId ?? actor.accountId;
    const actingForOther = hostAccountId !== actor.accountId;

    if (!actingForOther) return hostAccountId;

    // Acting for another account requires either org-wide authority or a live
    // delegation (Assistant). The target must be an ACTIVE org member.
    const targetMembership = await this.prisma.membership.findFirst({
      where: { organizationId: orgId, accountId: hostAccountId, status: 'ACTIVE' },
    });
    if (targetMembership === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }

    if (role === 'OWNER' || role === 'ADMIN') return hostAccountId;

    if (role === 'ASSISTANT') {
      const live = await this.findLiveDelegation(orgId, hostAccountId, actor.accountId);
      if (live === null) {
        await this.audit.record(
          IdentityEvents.accessDenied({
            actorAccountId: actor.accountId,
            organizationId: orgId,
            attempted: `meeting:${attempted}:delegated`,
            reason: 'delegation_required',
            targetType: 'Account',
            targetId: hostAccountId,
            correlationId: actor.correlationId,
          }),
        );
        throw new AppException(
          HttpStatus.FORBIDDEN,
          'DELEGATION_REQUIRED',
          'A live delegation is required to schedule for this host',
        );
      }
      return hostAccountId;
    }

    // HOST cannot set another host; any other role lacks the permission anyway.
    throw new AppException(
      HttpStatus.FORBIDDEN,
      'DELEGATION_REQUIRED',
      'You cannot schedule for another host',
    );
  }

  private async findLiveDelegation(
    organizationId: string,
    hostAccountId: string,
    assistantAccountId: string,
  ): Promise<{ id: string } | null> {
    return this.prisma.meetingDelegation.findFirst({
      where: {
        organizationId,
        hostAccountId,
        assistantAccountId,
        revokedAt: null,
      },
      select: { id: true },
    });
  }

  private async enforcePlanLimits(
    orgId: string,
    durationMinutes: number,
  ): Promise<void> {
    const limits = await this.planLimits.getLimits(orgId);
    if (
      limits.maxDurationMinutes !== null &&
      durationMinutes > limits.maxDurationMinutes
    ) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'PLAN_LIMIT_EXCEEDED',
        `Meeting duration exceeds the plan limit of ${limits.maxDurationMinutes} minutes`,
      );
    }
    if (limits.maxConcurrentActiveMeetings !== null) {
      const active = await this.prisma.meeting.count({
        where: {
          organizationId: orgId,
          status: { in: ['SCHEDULED', 'STARTED'] },
        },
      });
      if (active >= limits.maxConcurrentActiveMeetings) {
        throw new AppException(
          HttpStatus.FORBIDDEN,
          'PLAN_LIMIT_EXCEEDED',
          'The plan limit on concurrent active meetings would be exceeded',
        );
      }
    }
  }

  private async computeConflicts(
    orgId: string,
    hostAccountId: string,
    meetingId: string,
    occurrences: MeetingOccurrence[],
  ): Promise<CreateMeetingResponseDto['conflicts']> {
    const conflicts: CreateMeetingResponseDto['conflicts'] = [];
    for (const occ of occurrences) {
      const end = new Date(occ.startsAt.getTime() + occ.durationMinutes * 60_000);
      const overlapping = await this.prisma.meetingOccurrence.findMany({
        where: {
          organizationId: orgId,
          meetingId: { not: meetingId },
          status: { in: ['SCHEDULED', 'STARTED'] },
          meeting: { hostAccountId },
          startsAt: { lt: end },
        },
        include: { meeting: { select: { title: true } } },
        take: 20,
      });
      for (const other of overlapping) {
        const otherEnd = new Date(
          other.startsAt.getTime() + other.durationMinutes * 60_000,
        );
        if (otherEnd > occ.startsAt) {
          conflicts.push({
            meetingId: other.meetingId,
            occurrenceId: other.id,
            startsAt: other.startsAt.toISOString(),
            title: other.meeting.title,
          });
        }
      }
    }
    return conflicts;
  }

  private ownScopeFilter(actor: RequestActor): Prisma.MeetingWhereInput {
    const role = actor.membership?.role;
    if (role === undefined || ROLES_ORG_WIDE.has(role)) return {};
    if (role === 'HOST') return { hostAccountId: actor.accountId };
    if (role === 'ASSISTANT') {
      // own + delegated hosts.
      return {
        OR: [
          { hostAccountId: actor.accountId },
          { createdByAccountId: actor.accountId },
        ],
      };
    }
    // No visibility otherwise (defensive — guard already blocks).
    return { id: '__none__' };
  }

  private isOrgWide(actor: RequestActor): boolean {
    const role = actor.membership?.role;
    return role !== undefined && ROLES_ORG_WIDE.has(role);
  }

  private async canSeeMeeting(
    actor: RequestActor,
    meeting: Meeting,
  ): Promise<boolean> {
    const role = actor.membership?.role;
    if (role === undefined) return false;
    if (ROLES_ORG_WIDE.has(role)) return true;
    if (role === 'HOST') return meeting.hostAccountId === actor.accountId;
    if (role === 'ASSISTANT') {
      if (
        meeting.hostAccountId === actor.accountId ||
        meeting.createdByAccountId === actor.accountId
      ) {
        return true;
      }
      const live = await this.findLiveDelegation(
        meeting.organizationId,
        meeting.hostAccountId,
        actor.accountId,
      );
      return live !== null;
    }
    return false;
  }

  private invalidState(): AppException {
    return new AppException(
      HttpStatus.CONFLICT,
      'INVALID_MEETING_STATE',
      'The meeting is in an incompatible state for this action',
    );
  }
}
