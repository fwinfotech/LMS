import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type {
  Meeting,
  MeetingOccurrence,
  Prisma,
  PrismaClient,
  RecurrenceRule,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { MeetingEvents } from '../audit/meeting-events.js';
import { AppException } from '../common/app.exception.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  ListOccurrencesQueryDto,
  SeriesUpdateResponseDto,
  UpdateOccurrenceRequestDto,
  UpdateSeriesRequestDto,
} from './dto/occurrences.dto.js';
import type { OccurrenceDto } from './dto/meetings.dto.js';
import { JoinLinksService } from './join-links.service.js';
import {
  toMeetingDto,
  toOccurrenceDto,
} from './meetings.mappers.js';
import { MeetingsService } from './meetings.service.js';
import { RecurrenceService } from './recurrence.service.js';
import { RemindersService } from './reminders.service.js';

const NOT_RESCHEDULABLE = new Set(['STARTED', 'ENDED', 'CANCELLED', 'SKIPPED']);

/**
 * T038/T039 — occurrence + series editing (R1/R2/R11). Single-occurrence edits
 * affect ONLY that occurrence (isOverride=true, originalStartsAt preserved as
 * the RECURRENCE-ID); series edits re-materialize FUTURE, not-yet-started,
 * non-overridden occurrences and preserve overrides unless resetOverrides.
 */
@Injectable({ scope: Scope.REQUEST })
export class OccurrencesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    private readonly meetings: MeetingsService,
    private readonly recurrence: RecurrenceService,
    private readonly reminders: RemindersService,
    private readonly joinLinks: JoinLinksService,
  ) {}

  async list(
    actor: RequestActor,
    meetingId: string,
    query: ListOccurrencesQueryDto,
  ): Promise<Page<OccurrenceDto>> {
    await this.meetings.findVisibleMeeting(actor, meetingId);
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.meetingOccurrence.findMany({
      where: {
        meetingId,
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.from !== undefined
          ? { startsAt: { gte: new Date(query.from) } }
          : {}),
        ...(query.to !== undefined
          ? { startsAt: { lte: new Date(query.to) } }
          : {}),
      },
      orderBy: [{ sequence: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    return buildPage(rows, limit, toOccurrenceDto);
  }

  async get(
    actor: RequestActor,
    meetingId: string,
    occurrenceId: string,
  ): Promise<OccurrenceDto> {
    await this.meetings.findVisibleMeeting(actor, meetingId);
    const occ = await this.loadOccurrence(meetingId, occurrenceId);
    return toOccurrenceDto(occ);
  }

  /** Single-occurrence edit/reschedule → isOverride (FR-013). */
  async update(
    actor: RequestActor,
    meetingId: string,
    occurrenceId: string,
    dto: UpdateOccurrenceRequestDto,
  ): Promise<OccurrenceDto> {
    const meeting = await this.meetings.findMeetingForMutation(actor, meetingId);
    const occ = await this.loadOccurrence(meetingId, occurrenceId);
    if (NOT_RESCHEDULABLE.has(occ.status)) {
      throw this.invalidState();
    }
    const newStart =
      dto.startsAt !== undefined ? new Date(dto.startsAt) : occ.startsAt;
    if (dto.startsAt !== undefined && newStart.getTime() <= Date.now()) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'MEETING_START_IN_PAST',
        'The new start is in the past',
      );
    }
    const duration = dto.durationMinutes ?? occ.durationMinutes;
    const oldStart = occ.startsAt;
    const isReschedule = dto.startsAt !== undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.meetingOccurrence.update({
        where: { id: occ.id },
        data: {
          startsAt: newStart,
          durationMinutes: duration,
          // Mark as override for recurring meetings; originalStartsAt is the
          // RECURRENCE-ID and is preserved (never rewritten).
          ...(meeting.type === 'RECURRING' ? { isOverride: true } : {}),
        },
      });
      // This occurrence's links stay valid but their window moves.
      const { validFrom, validUntil } = this.joinLinks.computeWindow(
        newStart,
        duration,
      );
      await tx.joinLink.updateMany({
        where: { occurrenceId: occ.id, revokedAt: null },
        data: { validFrom, validUntil },
      });
      await this.reminders.recompute(tx, row, {
        actorAccountId: actor.accountId,
        organizationId: meeting.organizationId,
        correlationId: actor.correlationId,
      });
      if (isReschedule) {
        await this.audit.record(
          MeetingEvents.occurrenceRescheduled({
            organizationId: meeting.organizationId,
            actorAccountId: actor.accountId,
            occurrenceId: occ.id,
            oldStartsAt: oldStart,
            newStartsAt: newStart,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      } else {
        await this.audit.record(
          MeetingEvents.occurrenceUpdated({
            organizationId: meeting.organizationId,
            actorAccountId: actor.accountId,
            occurrenceId: occ.id,
            oldValue: { durationMinutes: occ.durationMinutes },
            newValue: { durationMinutes: duration },
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }
      return row;
    });
    return toOccurrenceDto(updated);
  }

  /** Skip a single occurrence (FR-014) — links revoked, reminders cancelled. */
  async skip(
    actor: RequestActor,
    meetingId: string,
    occurrenceId: string,
  ): Promise<OccurrenceDto> {
    return this.terminateOccurrence(actor, meetingId, occurrenceId, 'SKIPPED');
  }

  /** Cancel a single occurrence (FR-016) — terminal, links revoked. */
  async cancel(
    actor: RequestActor,
    meetingId: string,
    occurrenceId: string,
  ): Promise<OccurrenceDto> {
    return this.terminateOccurrence(actor, meetingId, occurrenceId, 'CANCELLED');
  }

  private async terminateOccurrence(
    actor: RequestActor,
    meetingId: string,
    occurrenceId: string,
    target: 'SKIPPED' | 'CANCELLED',
  ): Promise<OccurrenceDto> {
    const meeting = await this.meetings.findMeetingForMutation(actor, meetingId);
    const occ = await this.loadOccurrence(meetingId, occurrenceId);
    // SKIP only from a not-yet-started occurrence; CANCEL also from STARTED.
    const blocked =
      target === 'SKIPPED'
        ? new Set(['STARTED', 'ENDED', 'CANCELLED', 'SKIPPED'])
        : new Set(['ENDED', 'CANCELLED', 'SKIPPED']);
    if (blocked.has(occ.status)) {
      throw this.invalidState();
    }
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.meetingOccurrence.update({
        where: { id: occ.id },
        data: {
          status: target,
          ...(target === 'CANCELLED' ? { cancelledAt: now } : {}),
        },
      });
      // Revoke this occurrence's live links.
      const liveLinks = await tx.joinLink.findMany({
        where: { occurrenceId: occ.id, revokedAt: null },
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
      await this.reminders.cancelPendingForOccurrence(tx, occ.id, {
        actorAccountId: actor.accountId,
        organizationId: meeting.organizationId,
        correlationId: actor.correlationId,
      });
      if (target === 'SKIPPED') {
        await this.audit.record(
          MeetingEvents.occurrenceSkipped({
            organizationId: meeting.organizationId,
            actorAccountId: actor.accountId,
            occurrenceId: occ.id,
            oldStatus: occ.status,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      } else {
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
      return row;
    });
    return toOccurrenceDto(updated);
  }

  /** Series edit (FR-015, US1-AS4) — re-anchor future non-overridden slots. */
  async updateSeries(
    actor: RequestActor,
    meetingId: string,
    dto: UpdateSeriesRequestDto,
  ): Promise<SeriesUpdateResponseDto> {
    const meeting = await this.meetings.findMeetingForMutation(actor, meetingId);
    if (meeting.status === 'CANCELLED' || meeting.status === 'ENDED') {
      throw this.invalidState();
    }
    const rule = await this.tenantPrisma.tenant.recurrenceRule.findUnique({
      where: { meetingId: meeting.id },
    });
    if (rule === null || meeting.type !== 'RECURRING') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_MEETING_STATE',
        'This is not a recurring meeting',
      );
    }
    if (dto.durationMinutes !== undefined && dto.durationMinutes <= 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DURATION',
        'durationMinutes must be positive',
      );
    }

    const spec = dto.recurrence !== undefined
      ? this.meetings.toRecurrenceSpec(dto.recurrence)
      : {
          freq: rule.freq,
          interval: rule.interval,
          byWeekday: rule.byWeekday,
          count: rule.count,
          until: rule.until,
        };
    const duration = dto.durationMinutes ?? meeting.durationMinutes;
    const timezone = meeting.timezone;
    const now = new Date();

    // Determine the new first-start wall-clock. If firstStartLocal supplied,
    // use it; else derive from the earliest future non-overridden occurrence's
    // existing wall-clock (its originalStartsAt civil frame).
    const firstStartLocal =
      dto.firstStartLocal ??
      (await this.deriveFirstStartLocal(meeting, timezone, now));

    const horizonEnd = this.meetings.horizonEnd(now);
    let expanded;
    try {
      expanded = this.recurrence.expand(
        spec,
        firstStartLocal,
        timezone,
        now,
        horizonEnd,
      );
    } catch (err) {
      if (err instanceof AppException) throw err;
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'INVALID_RECURRENCE_RULE',
        'The recurrence rule is invalid',
      );
    }

    const rruleString = this.recurrence.buildRruleString(spec, firstStartLocal);

    const result = await this.prisma.$transaction(async (tx) => {
      // Existing future occurrences, split into preserved overrides and
      // re-slottable non-overridden occurrences. Matching is POSITIONAL (the
      // Nth future non-overridden occurrence adopts the Nth new slot) so a
      // time change re-anchors correctly even though the civil anchor moves.
      const existing = await tx.meetingOccurrence.findMany({
        where: {
          meetingId: meeting.id,
          status: 'SCHEDULED',
          startsAt: { gt: now },
        },
        orderBy: { startsAt: 'asc' },
      });

      const resetting = dto.resetOverrides === true;
      const preservedOverrides = resetting
        ? []
        : existing.filter((o) => o.isOverride);
      // When resetting, overrides are treated as ordinary re-slottable slots.
      const reslottable = existing.filter((o) => resetting || !o.isOverride);

      // New slots that don't collide with a preserved override's anchor.
      const preservedAnchors = new Set(
        preservedOverrides
          .map((o) => o.originalStartsAt?.getTime())
          .filter((t): t is number => t !== undefined),
      );
      const openSlots = expanded.filter(
        (s) => !preservedAnchors.has(s.originalStartsAt.getTime()),
      );

      let maxSeq = await this.maxSequence(tx, meeting.id);
      const touched: MeetingOccurrence[] = [...preservedOverrides];

      for (let i = 0; i < openSlots.length; i += 1) {
        const slot = openSlots[i]!;
        const current = reslottable[i];
        if (current !== undefined) {
          const row = await tx.meetingOccurrence.update({
            where: { id: current.id },
            data: {
              startsAt: slot.startsAt,
              durationMinutes: duration,
              timezone,
              originalStartsAt: slot.originalStartsAt,
              isOverride: false,
            },
          });
          const { validFrom, validUntil } = this.joinLinks.computeWindow(
            slot.startsAt,
            duration,
          );
          await tx.joinLink.updateMany({
            where: { occurrenceId: current.id, revokedAt: null },
            data: { validFrom, validUntil },
          });
          await this.reminders.recompute(tx, row, {
            actorAccountId: actor.accountId,
            organizationId: meeting.organizationId,
            correlationId: actor.correlationId,
          });
          touched.push(row);
        } else {
          // A new slot introduced by the rule change (more slots than before).
          maxSeq += 1;
          const created = await tx.meetingOccurrence.create({
            data: {
              organizationId: meeting.organizationId,
              meetingId: meeting.id,
              startsAt: slot.startsAt,
              durationMinutes: duration,
              timezone,
              sequence: maxSeq,
              originalStartsAt: slot.originalStartsAt,
            },
          });
          for (const role of ['HOST', 'PARTICIPANT'] as const) {
            const issued = await this.joinLinks.issue(tx, {
              organizationId: meeting.organizationId,
              meeting,
              occurrence: created,
              role,
              createdByAccountId: actor.accountId,
            });
            await this.audit.record(
              MeetingEvents.joinLinkIssued({
                organizationId: meeting.organizationId,
                actorAccountId: actor.accountId,
                joinLinkId: issued.link.id,
                role,
                scope: 'occurrence',
                occurrenceId: created.id,
                validUntil: issued.link.validUntil,
                correlationId: actor.correlationId,
              }),
              tx,
            );
          }
          await this.reminders.scheduleForOccurrence(
            tx,
            created,
            this.reminders.defaultOffsets(),
            {
              actorAccountId: actor.accountId,
              organizationId: meeting.organizationId,
              correlationId: actor.correlationId,
            },
          );
          touched.push(created);
        }
      }

      // Surplus re-slottable occurrences (new rule has fewer slots) → cancel.
      for (let i = openSlots.length; i < reslottable.length; i += 1) {
        const surplus = reslottable[i]!;
        await tx.meetingOccurrence.update({
          where: { id: surplus.id },
          data: { status: 'CANCELLED', cancelledAt: now },
        });
        await tx.joinLink.updateMany({
          where: { occurrenceId: surplus.id, revokedAt: null },
          data: { revokedAt: now },
        });
        await this.reminders.cancelPendingForOccurrence(tx, surplus.id, {
          actorAccountId: actor.accountId,
          organizationId: meeting.organizationId,
          correlationId: actor.correlationId,
        });
        await this.audit.record(
          MeetingEvents.occurrenceCancelled({
            organizationId: meeting.organizationId,
            actorAccountId: actor.accountId,
            occurrenceId: surplus.id,
            oldStatus: surplus.status,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }

      // Update the rule + meeting duration.
      await tx.recurrenceRule.update({
        where: { id: rule.id },
        data: {
          rrule: rruleString,
          freq: spec.freq,
          interval: spec.interval,
          byWeekday: spec.byWeekday,
          count: spec.count,
          until: spec.until,
          materializedTo: horizonEnd,
        },
      });
      const updatedMeeting =
        dto.durationMinutes !== undefined
          ? await tx.meeting.update({
              where: { id: meeting.id },
              data: { durationMinutes: duration },
            })
          : meeting;

      await this.audit.record(
        MeetingEvents.seriesUpdated({
          organizationId: meeting.organizationId,
          actorAccountId: actor.accountId,
          meetingId: meeting.id,
          oldValue: { rrule: rule.rrule },
          newValue: { rrule: rruleString, affectedOccurrences: touched.length },
          correlationId: actor.correlationId,
        }),
        tx,
      );

      return { meeting: updatedMeeting, touched };
    });

    const allOccurrences =
      await this.tenantPrisma.tenant.meetingOccurrence.findMany({
        where: { meetingId: meeting.id },
        orderBy: { sequence: 'asc' },
      });
    const freshRule = await this.tenantPrisma.tenant.recurrenceRule.findUnique({
      where: { meetingId: meeting.id },
    });

    return {
      meeting: toMeetingDto(result.meeting, freshRule),
      occurrences: allOccurrences.map(toOccurrenceDto),
    };
  }

  /** Series cancel (FR-016, US1-AS5) — future cancelled, past retained. */
  async cancelSeries(
    actor: RequestActor,
    meetingId: string,
  ): Promise<{ meeting: ReturnType<typeof toMeetingDto> }> {
    const meeting = await this.meetings.findMeetingForMutation(actor, meetingId);
    if (meeting.status === 'CANCELLED' || meeting.status === 'ENDED') {
      throw this.invalidState();
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const future = await tx.meetingOccurrence.findMany({
        where: {
          meetingId: meeting.id,
          status: { in: ['SCHEDULED', 'STARTED'] },
        },
      });
      let cancelledCount = 0;
      for (const occ of future) {
        await tx.meetingOccurrence.update({
          where: { id: occ.id },
          data: { status: 'CANCELLED', cancelledAt: now },
        });
        const liveLinks = await tx.joinLink.findMany({
          where: { occurrenceId: occ.id, revokedAt: null },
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
        await this.reminders.cancelPendingForOccurrence(tx, occ.id, {
          actorAccountId: actor.accountId,
          organizationId: meeting.organizationId,
          correlationId: actor.correlationId,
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
        cancelledCount += 1;
      }
      // Revoke any whole-meeting links too.
      const meetingLinks = await tx.joinLink.findMany({
        where: { meetingId: meeting.id, occurrenceId: null, revokedAt: null },
      });
      for (const link of meetingLinks) {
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
      const m = await tx.meeting.update({
        where: { id: meeting.id },
        data: { status: 'CANCELLED', cancelledAt: now },
      });
      await this.audit.record(
        MeetingEvents.seriesCancelled({
          organizationId: meeting.organizationId,
          actorAccountId: actor.accountId,
          meetingId: meeting.id,
          cancelledOccurrences: cancelledCount,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return m;
    });
    return { meeting: toMeetingDto(updated, null) };
  }

  // --- helpers --------------------------------------------------------------

  private async loadOccurrence(
    meetingId: string,
    occurrenceId: string,
  ): Promise<MeetingOccurrence> {
    const occ = await this.tenantPrisma.tenant.meetingOccurrence.findFirst({
      where: { id: occurrenceId, meetingId },
    });
    if (occ === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    return occ;
  }

  private async maxSequence(
    tx: Prisma.TransactionClient,
    meetingId: string,
  ): Promise<number> {
    const top = await tx.meetingOccurrence.findFirst({
      where: { meetingId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    return top?.sequence ?? -1;
  }

  private async deriveFirstStartLocal(
    meeting: Meeting,
    timezone: string,
    now: Date,
  ): Promise<string> {
    const next = await this.tenantPrisma.tenant.meetingOccurrence.findFirst({
      where: { meetingId: meeting.id, status: 'SCHEDULED', startsAt: { gt: now } },
      orderBy: { startsAt: 'asc' },
    });
    const anchor = next?.originalStartsAt ?? next?.startsAt ?? meeting.createdAt;
    // The stored originalStartsAt is the UTC-naive civil frame; format it.
    return formatCivil(anchor, next?.originalStartsAt !== null && next !== null, timezone);
  }

  private invalidState(): AppException {
    return new AppException(
      HttpStatus.CONFLICT,
      'INVALID_MEETING_STATE',
      'The occurrence is in an incompatible state for this action',
    );
  }
}

// Cast helper to satisfy DTO arrays where toMeetingDto returns a typed shape.
export type { RecurrenceRule };

/**
 * Format an anchor instant as a wall-clock `YYYY-MM-DDTHH:mm` string. When the
 * anchor is a UTC-naive civil Date (originalStartsAt), read its UTC fields
 * directly; otherwise convert the absolute instant in the zone.
 */
function formatCivil(anchor: Date, isCivilNaive: boolean, timezone: string): string {
  if (isCivilNaive) {
    const y = anchor.getUTCFullYear();
    const mo = pad(anchor.getUTCMonth() + 1);
    const d = pad(anchor.getUTCDate());
    const h = pad(anchor.getUTCHours());
    const mi = pad(anchor.getUTCMinutes());
    return `${y}-${mo}-${d}T${h}:${mi}`;
  }
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(anchor);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}
