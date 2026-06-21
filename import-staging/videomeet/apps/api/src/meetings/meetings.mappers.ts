import type {
  JoinLink,
  Meeting,
  MeetingOccurrence,
  RecurrenceRule,
} from '@repo/database';
import type {
  JoinLinkDto,
  MeetingDto,
  MeetingSummaryDto,
  MeetingTypeDto,
  OccurrenceDto,
  RecurrenceDto,
  RecurrenceFreqDto,
} from './dto/meetings.dto.js';
import type { ReminderDto } from './dto/reminders.dto.js';
import type { DelegationDto } from './dto/delegations.dto.js';

export function toRecurrenceDto(rule: RecurrenceRule): RecurrenceDto {
  return {
    freq: rule.freq as RecurrenceFreqDto,
    interval: rule.interval,
    byWeekday: rule.byWeekday,
    count: rule.count,
    until: rule.until !== null ? rule.until.toISOString() : null,
  };
}

export function toMeetingDto(
  meeting: Meeting,
  recurrence: RecurrenceRule | null,
): MeetingDto {
  return {
    id: meeting.id,
    organizationId: meeting.organizationId,
    type: meeting.type as MeetingTypeDto,
    status: meeting.status,
    title: meeting.title,
    timezone: meeting.timezone,
    durationMinutes: meeting.durationMinutes,
    hostAccountId: meeting.hostAccountId,
    createdByAccountId: meeting.createdByAccountId,
    admissionPolicy: meeting.admissionPolicy,
    recordingDefault: meeting.recordingDefault,
    layoutMode: meeting.layoutMode,
    templateId: meeting.templateId,
    requiredSteps: meeting.requiredSteps,
    recurrence: recurrence !== null ? toRecurrenceDto(recurrence) : null,
    createdAt: meeting.createdAt.toISOString(),
    updatedAt: meeting.updatedAt.toISOString(),
    startedAt: meeting.startedAt !== null ? meeting.startedAt.toISOString() : null,
    endedAt: meeting.endedAt !== null ? meeting.endedAt.toISOString() : null,
    cancelledAt:
      meeting.cancelledAt !== null ? meeting.cancelledAt.toISOString() : null,
  };
}

export function toMeetingSummaryDto(
  meeting: Meeting,
  nextOccurrenceStartsAt: Date | null,
): MeetingSummaryDto {
  return {
    id: meeting.id,
    type: meeting.type as MeetingTypeDto,
    status: meeting.status,
    title: meeting.title,
    timezone: meeting.timezone,
    durationMinutes: meeting.durationMinutes,
    hostAccountId: meeting.hostAccountId,
    nextOccurrenceStartsAt:
      nextOccurrenceStartsAt !== null
        ? nextOccurrenceStartsAt.toISOString()
        : null,
    createdAt: meeting.createdAt.toISOString(),
  };
}

export function toOccurrenceDto(occ: MeetingOccurrence): OccurrenceDto {
  return {
    id: occ.id,
    meetingId: occ.meetingId,
    startsAt: occ.startsAt.toISOString(),
    durationMinutes: occ.durationMinutes,
    timezone: occ.timezone,
    status: occ.status,
    sequence: occ.sequence,
    isOverride: occ.isOverride,
    originalStartsAt:
      occ.originalStartsAt !== null ? occ.originalStartsAt.toISOString() : null,
  };
}

export function toJoinLinkDto(
  link: JoinLink,
  url: string | null,
): JoinLinkDto {
  return {
    id: link.id,
    role: link.role,
    meetingId: link.meetingId,
    occurrenceId: link.occurrenceId,
    ...(url !== null ? { url } : {}),
    validFrom: link.validFrom.toISOString(),
    validUntil: link.validUntil.toISOString(),
    revokedAt: link.revokedAt !== null ? link.revokedAt.toISOString() : null,
  };
}

export function toReminderDto(row: {
  id: string;
  occurrenceId: string;
  offsetMinutes: number;
  dueAt: Date;
  channel: string;
  recipientScope: string;
  state: string;
  firedAt: Date | null;
  stale: boolean;
}): ReminderDto {
  return {
    id: row.id,
    occurrenceId: row.occurrenceId,
    offsetMinutes: row.offsetMinutes,
    dueAt: row.dueAt.toISOString(),
    channel: row.channel as 'EMAIL',
    recipientScope: row.recipientScope as 'ALL' | 'HOST' | 'PARTICIPANTS',
    state: row.state as 'PENDING' | 'FIRED' | 'CANCELLED' | 'SKIPPED',
    firedAt: row.firedAt !== null ? row.firedAt.toISOString() : null,
    stale: row.stale,
  };
}

export function toDelegationDto(row: {
  id: string;
  hostAccountId: string;
  assistantAccountId: string;
  grantedByAccountId: string;
  createdAt: Date;
  revokedAt: Date | null;
}): DelegationDto {
  return {
    id: row.id,
    hostAccountId: row.hostAccountId,
    assistantAccountId: row.assistantAccountId,
    grantedByAccountId: row.grantedByAccountId,
    createdAt: row.createdAt.toISOString(),
    revokedAt: row.revokedAt !== null ? row.revokedAt.toISOString() : null,
  };
}
