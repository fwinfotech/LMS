/**
 * T043 — the dependency-free PDF writer (FR-020): bytes start with %PDF-, deterministic for
 * fixed input, self-describes (org/scope present), and renders an empty-state line for zero
 * rows.
 */
import { describe, expect, it } from 'vitest';

import { renderAttendancePdf } from '../src/attendance/attendance-pdf.js';
import type { AttendanceRecordItemDto } from '../src/attendance/dto/attendance-report.dto.js';

const FIXED = new Date('2026-06-13T10:30:00.000Z');

function item(name: string): AttendanceRecordItemDto {
  return {
    recordId: 'r',
    meetingId: 'm',
    mediaSessionId: 's',
    occurrenceId: null,
    subject: { type: 'ACCOUNT', accountId: 'a', guestId: null, displayName: name },
    creditedMinutes: 30,
    breakoutMinutes: 0,
    firstJoinAt: '2026-06-13T10:00:00.000Z',
    lastLeaveAt: '2026-06-13T10:30:00.000Z',
    lateJoin: false,
    earlyLeave: false,
    effectiveLengthMinutes: 30,
    effectiveLengthBasis: 'ACTUAL',
    derivedVerdict: 'PRESENT',
    effectiveVerdict: 'PRESENT',
    overridden: false,
    override: null,
    participationScore: 90,
    scoreInputs: null,
    certificate: null,
  };
}

function asText(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

describe('renderAttendancePdf (FR-020, R6)', () => {
  it('produces a valid PDF (starts with %PDF-, ends with %%EOF)', () => {
    const bytes = renderAttendancePdf({
      organizationName: 'Acme Yoga',
      scopeLabel: '2026-06-01 -> 2026-06-30',
      generatedAt: FIXED,
      items: [item('Asha'), item('Ravi')],
    });
    const text = asText(bytes);
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('is deterministic for a fixed input + generatedAt', () => {
    const input = {
      organizationName: 'Acme Yoga',
      scopeLabel: 'session s1',
      generatedAt: FIXED,
      items: [item('Asha')],
    };
    const a = renderAttendancePdf(input);
    const b = renderAttendancePdf(input);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it('self-describes (org name + scope embedded in the content stream)', () => {
    const text = asText(
      renderAttendancePdf({
        organizationName: 'Acme Yoga',
        scopeLabel: 'June cohort',
        generatedAt: FIXED,
        items: [item('Asha')],
      }),
    );
    expect(text).toContain('Acme Yoga');
    expect(text).toContain('June cohort');
  });

  it('renders an empty-state line for zero rows (still valid)', () => {
    const text = asText(
      renderAttendancePdf({
        organizationName: 'Acme Yoga',
        scopeLabel: 'empty range',
        generatedAt: FIXED,
        items: [],
      }),
    );
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toContain('No attendance in range.');
  });
});
