/**
 * T042 — the pure CSV serializer (FR-020): faithful columns, RFC-4180 quoting of names with
 * commas/quotes, header-only for empty input.
 */
import { describe, expect, it } from 'vitest';
import {
  ATTENDANCE_CSV_HEADER,
  attendanceToCsv,
} from '../src/attendance/attendance-csv.js';
import type { AttendanceRecordItemDto } from '../src/attendance/dto/attendance-report.dto.js';

function item(overrides: Partial<AttendanceRecordItemDto> = {}): AttendanceRecordItemDto {
  return {
    recordId: 'r1',
    meetingId: 'm1',
    mediaSessionId: 's1',
    occurrenceId: null,
    subject: { type: 'ACCOUNT', accountId: 'a1', guestId: null, displayName: 'Asha' },
    creditedMinutes: 47,
    breakoutMinutes: 12,
    firstJoinAt: '2026-06-13T10:00:00.000Z',
    lastLeaveAt: '2026-06-13T10:59:00.000Z',
    lateJoin: false,
    earlyLeave: true,
    effectiveLengthMinutes: 59,
    effectiveLengthBasis: 'ACTUAL',
    derivedVerdict: 'PARTIAL',
    effectiveVerdict: 'PRESENT',
    overridden: true,
    override: null,
    participationScore: 72,
    scoreInputs: null,
    certificate: { id: 'c1', status: 'ISSUED', issuedAt: '2026-06-13T11:00:00.000Z' },
    ...overrides,
  };
}

describe('attendanceToCsv (FR-020)', () => {
  it('emits the header row even for an empty input (valid empty artifact)', () => {
    const csv = attendanceToCsv([]);
    expect(csv).toBe(ATTENDANCE_CSV_HEADER.join(','));
    expect(csv.split('\r\n')).toHaveLength(1);
  });

  it('faithfully serializes a row with the expected columns', () => {
    const csv = attendanceToCsv([item()]);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(ATTENDANCE_CSV_HEADER.join(','));
    expect(lines[1]).toContain('ACCOUNT');
    expect(lines[1]).toContain('Asha');
    expect(lines[1]).toContain('47');
    expect(lines[1]).toContain('PRESENT');
    expect(lines[1]).toContain('ISSUED');
  });

  it('RFC-4180 quotes a display name with a comma / quote', () => {
    const csv = attendanceToCsv([
      item({
        subject: {
          type: 'GUEST',
          accountId: null,
          guestId: 'g1',
          displayName: 'Doe, "Jane"',
        },
      }),
    ]);
    const row = csv.split('\r\n')[1] ?? '';
    expect(row).toContain('"Doe, ""Jane"""');
  });
});
