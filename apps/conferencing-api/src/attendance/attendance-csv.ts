import type { AttendanceRecordItemDto } from './dto/attendance-report.dto.js';

/** Quote a CSV field (RFC 4180): wrap in quotes + escape inner quotes when needed. */
function csvField(value: string | number | boolean | null): string {
  if (value === null) return '';
  const s = typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** The self-describing CSV column header (FR-020; contracts/exports.md). */
export const ATTENDANCE_CSV_HEADER = [
  'subject_kind',
  'subject_id',
  'subject_name',
  'meeting_id',
  'session_date',
  'first_join',
  'last_leave',
  'credited_minutes',
  'breakout_minutes',
  'late_join',
  'early_leave',
  'derived_verdict',
  'effective_verdict',
  'participation_score',
  'certificate_status',
] as const;

/**
 * T037 — serialize attendance report rows to a faithful, machine-readable CSV artifact
 * (the consent-export precedent; FR-020). The header row is ALWAYS present (so an empty
 * range yields a valid header-only artifact, SC-007). Facts only — the subject id is the
 * pseudonymous account/guest id, never content.
 */
export function attendanceToCsv(items: readonly AttendanceRecordItemDto[]): string {
  const rows = items.map((item) =>
    [
      item.subject.type,
      item.subject.accountId ?? item.subject.guestId ?? null,
      item.subject.displayName,
      item.meetingId,
      item.firstJoinAt !== null ? item.firstJoinAt.slice(0, 10) : '',
      item.firstJoinAt,
      item.lastLeaveAt,
      item.creditedMinutes,
      item.breakoutMinutes,
      item.lateJoin,
      item.earlyLeave,
      item.derivedVerdict,
      item.effectiveVerdict,
      item.participationScore,
      item.certificate?.status ?? '',
    ]
      .map(csvField)
      .join(','),
  );
  return [ATTENDANCE_CSV_HEADER.join(','), ...rows].join('\r\n');
}
