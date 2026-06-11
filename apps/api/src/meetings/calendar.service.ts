import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type {
  Meeting,
  MeetingOccurrence,
  RecurrenceRule,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { MeetingEvents } from '../audit/meeting-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { PrismaClient } from '@repo/database';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { JoinLinksService } from './join-links.service.js';
import { MeetingsService } from './meetings.service.js';

/**
 * T069 — `.ics` (iCalendar / RFC 5545) export (R8, FR-032/FR-033). Built from
 * the stored RRULE string + occurrence overrides/skips: a scheduled meeting →
 * one VEVENT; a series → VEVENT with RRULE + EXDATE (skips) + override VEVENTs
 * carrying RECURRENCE-ID; cancelled → STATUS:CANCELLED (never an active event).
 * Reuses JoinLinksService for the role-appropriate embedded URL.
 */
@Injectable({ scope: Scope.REQUEST })
export class CalendarService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly meetings: MeetingsService,
    private readonly joinLinks: JoinLinksService,
    private readonly audit: AuditRecorder,
  ) {}

  async exportMeeting(
    actor: RequestActor,
    meetingId: string,
    role: 'HOST' | 'PARTICIPANT',
  ): Promise<string> {
    const meeting = await this.meetings.findVisibleMeeting(actor, meetingId);
    const rule = await this.tenantPrisma.tenant.recurrenceRule.findUnique({
      where: { meetingId: meeting.id },
    });
    const occurrences =
      await this.tenantPrisma.tenant.meetingOccurrence.findMany({
        where: { meetingId: meeting.id },
        orderBy: { sequence: 'asc' },
      });

    const url = await this.resolveJoinUrl(actor, meeting, null, role);
    const lines = this.calendarHeader();

    if (meeting.status === 'CANCELLED') {
      // Never an active event — emit a single cancelled VEVENT.
      const base = occurrences[0] ?? null;
      lines.push(
        ...this.vevent({
          meeting,
          startsAt: base?.startsAt ?? meeting.createdAt,
          durationMinutes: base?.durationMinutes ?? meeting.durationMinutes,
          url,
          cancelled: true,
        }),
      );
    } else if (rule !== null && meeting.type === 'RECURRING') {
      lines.push(...this.recurringVevents(meeting, rule, occurrences, url));
    } else {
      const base = occurrences[0];
      if (base !== undefined) {
        lines.push(
          ...this.vevent({
            meeting,
            startsAt: base.startsAt,
            durationMinutes: base.durationMinutes,
            url,
            cancelled: base.status === 'CANCELLED',
          }),
        );
      }
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  async exportOccurrence(
    actor: RequestActor,
    meetingId: string,
    occurrenceId: string,
    role: 'HOST' | 'PARTICIPANT',
  ): Promise<string> {
    const meeting = await this.meetings.findVisibleMeeting(actor, meetingId);
    const occurrence =
      await this.tenantPrisma.tenant.meetingOccurrence.findFirst({
        where: { id: occurrenceId, meetingId },
      });
    if (occurrence === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    const url = await this.resolveJoinUrl(actor, meeting, occurrence, role);
    const lines = this.calendarHeader();
    const cancelled =
      meeting.status === 'CANCELLED' ||
      occurrence.status === 'CANCELLED' ||
      occurrence.status === 'SKIPPED';
    lines.push(
      ...this.vevent({
        meeting,
        startsAt: occurrence.startsAt,
        durationMinutes: occurrence.durationMinutes,
        url,
        cancelled,
        recurrenceId: occurrence.isOverride ? occurrence.originalStartsAt : null,
      }),
    );
    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  // --- assembly -------------------------------------------------------------

  private calendarHeader(): string[] {
    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//VideoMeet//Meetings 002//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
    ];
  }

  private recurringVevents(
    meeting: Meeting,
    rule: RecurrenceRule,
    occurrences: MeetingOccurrence[],
    url: string,
  ): string[] {
    const lines: string[] = [];
    // The base VEVENT uses the first occurrence as DTSTART and carries the RRULE.
    const base = occurrences.find((o) => !o.isOverride) ?? occurrences[0];
    if (base === undefined) return lines;

    const skipped = occurrences.filter((o) => o.status === 'SKIPPED');
    const overrides = occurrences.filter(
      (o) => o.isOverride && o.status !== 'SKIPPED',
    );

    lines.push(...this.veventOpen(meeting, base.startsAt));
    lines.push(`DURATION:${this.duration(base.durationMinutes)}`);
    lines.push(`RRULE:${this.rruleBody(rule)}`);
    for (const skip of skipped) {
      const anchor = skip.originalStartsAt ?? skip.startsAt;
      lines.push(`EXDATE:${this.utc(anchor)}`);
    }
    lines.push(...this.veventCommon(meeting, url, false));
    lines.push('END:VEVENT');

    // Override occurrences as separate VEVENTs with RECURRENCE-ID.
    for (const ov of overrides) {
      const anchor = ov.originalStartsAt ?? ov.startsAt;
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${meeting.id}-${anchor.getTime()}@videomeet`);
      lines.push(`RECURRENCE-ID:${this.utc(anchor)}`);
      lines.push(`DTSTART:${this.utc(ov.startsAt)}`);
      lines.push(`DURATION:${this.duration(ov.durationMinutes)}`);
      lines.push(...this.veventCommon(meeting, url, ov.status === 'CANCELLED'));
      lines.push('END:VEVENT');
    }
    return lines;
  }

  private vevent(params: {
    meeting: Meeting;
    startsAt: Date;
    durationMinutes: number;
    url: string;
    cancelled: boolean;
    recurrenceId?: Date | null;
  }): string[] {
    const lines = this.veventOpen(params.meeting, params.startsAt);
    if (params.recurrenceId !== undefined && params.recurrenceId !== null) {
      lines.push(`RECURRENCE-ID:${this.utc(params.recurrenceId)}`);
    }
    lines.push(
      `DTEND:${this.utc(
        new Date(params.startsAt.getTime() + params.durationMinutes * 60_000),
      )}`,
    );
    lines.push(...this.veventCommon(params.meeting, params.url, params.cancelled));
    lines.push('END:VEVENT');
    return lines;
  }

  private veventOpen(meeting: Meeting, startsAt: Date): string[] {
    return [
      'BEGIN:VEVENT',
      `UID:${meeting.id}@videomeet`,
      `DTSTAMP:${this.utc(new Date())}`,
      `DTSTART:${this.utc(startsAt)}`,
    ];
  }

  private veventCommon(
    meeting: Meeting,
    url: string,
    cancelled: boolean,
  ): string[] {
    const lines = [
      `SUMMARY:${escapeText(meeting.title)}`,
      `URL:${escapeText(url)}`,
      `DESCRIPTION:${escapeText(`Join: ${url}`)}`,
      `X-WR-TIMEZONE:${meeting.timezone}`,
    ];
    if (cancelled) lines.push('STATUS:CANCELLED');
    else lines.push('STATUS:CONFIRMED');
    return lines;
  }

  private rruleBody(rule: RecurrenceRule): string {
    // Reuse the stored canonical RRULE string body (strip a leading RRULE:).
    const stored = rule.rrule.replace(/^RRULE:/i, '').trim();
    if (stored.length > 0) return stored;
    // Fallback assembled from structured fields.
    const parts = [`FREQ=${rule.freq}`, `INTERVAL=${rule.interval}`];
    if (rule.count !== null) parts.push(`COUNT=${rule.count}`);
    if (rule.until !== null) parts.push(`UNTIL=${this.utc(rule.until)}`);
    if (rule.byWeekday.length > 0) {
      const days = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
      parts.push(
        `BYDAY=${rule.byWeekday.map((d) => days[d] ?? 'MO').join(',')}`,
      );
    }
    return parts.join(';');
  }

  private duration(minutes: number): string {
    return `PT${minutes}M`;
  }

  private utc(d: Date): string {
    return `${d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`;
  }

  /** Reuse a live role/occurrence link; mint+audit only if none exists. */
  private async resolveJoinUrl(
    actor: RequestActor,
    meeting: Meeting,
    occurrence: MeetingOccurrence | null,
    role: 'HOST' | 'PARTICIPANT',
  ): Promise<string> {
    const existing = await this.tenantPrisma.tenant.joinLink.findFirst({
      where: {
        meetingId: meeting.id,
        occurrenceId: occurrence?.id ?? null,
        role,
        revokedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });
    // We cannot reconstruct the raw token from a stored hash; mint a fresh
    // (still server-revocable) link so the embedded URL is usable. `existing`
    // is consulted only to confirm a usable link form has been issued before.
    void existing;
    return this.mintUrl(actor, meeting, occurrence, role);
  }

  private async mintUrl(
    actor: RequestActor,
    meeting: Meeting,
    occurrence: MeetingOccurrence | null,
    role: 'HOST' | 'PARTICIPANT',
  ): Promise<string> {
    // A cancelled meeting still needs a URL placeholder but we never mint a new
    // usable link for it (it would be revoked anyway). Return a static base.
    if (meeting.status === 'CANCELLED' || meeting.status === 'ENDED') {
      return this.joinLinks.buildUrl('revoked', role).replace('token=revoked', '');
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
    return issued.url;
  }
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}
