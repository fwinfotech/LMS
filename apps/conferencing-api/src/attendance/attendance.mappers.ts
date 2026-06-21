import type { VmAttendanceRecord, VmCertificate } from '@repo/database';

import type {
  AttendanceRecordItemDto,
  AttendanceSubjectDto,
  AttendanceVerdictDto,
} from './dto/attendance-report.dto.js';
import type { CertificateDto } from './dto/certificate.dto.js';

/** Seconds → whole minutes (rounded) for the human report/export. */
export function secToMin(sec: number): number {
  return Math.round(sec / 60);
}

/** The effective verdict = override ?? derived (R4) — computed, never stored. */
export function effectiveVerdict(record: VmAttendanceRecord): AttendanceVerdictDto {
  return (record.overrideVerdict ?? record.derivedVerdict) as AttendanceVerdictDto;
}

function subjectOf(record: {
  accountId: string | null;
  guestIdentityId: string | null;
  displayName: string;
}): AttendanceSubjectDto {
  return {
    type: record.accountId !== null ? 'ACCOUNT' : 'GUEST',
    accountId: record.accountId,
    guestId: record.guestIdentityId,
    displayName: record.displayName,
  };
}

function scoreInputsOf(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined || typeof value !== 'object') return null;
  return value as Record<string, unknown>;
}

/** AttendanceRecord (+ optional certificate) → the report item DTO. */
export function toAttendanceRecordItemDto(
  record: VmAttendanceRecord & { certificate?: VmCertificate | null },
): AttendanceRecordItemDto {
  const overridden = record.overrideVerdict !== null;
  const cert = record.certificate ?? null;
  return {
    recordId: record.id,
    meetingId: record.meetingId,
    mediaSessionId: record.mediaSessionId,
    occurrenceId: record.occurrenceId,
    subject: subjectOf(record),
    creditedMinutes: secToMin(record.creditedDurationSec),
    breakoutMinutes: secToMin(record.breakoutDurationSec),
    firstJoinAt: record.firstJoinAt?.toISOString() ?? null,
    lastLeaveAt: record.lastLeaveAt?.toISOString() ?? null,
    lateJoin: record.lateJoin,
    earlyLeave: record.earlyLeave,
    effectiveLengthMinutes: secToMin(record.effectiveLengthSec),
    effectiveLengthBasis: record.effectiveLengthBasis,
    derivedVerdict: record.derivedVerdict as AttendanceVerdictDto,
    effectiveVerdict: effectiveVerdict(record),
    overridden,
    override:
      overridden && record.overrideAt !== null && record.overrideByAccountId !== null
        ? {
            byAccountId: record.overrideByAccountId,
            at: record.overrideAt.toISOString(),
            priorDerivedVerdict: (record.priorDerivedVerdict ??
              record.derivedVerdict) as AttendanceVerdictDto,
            reason: record.overrideReason,
          }
        : null,
    participationScore: record.participationScore,
    scoreInputs: scoreInputsOf(record.scoreInputs),
    certificate:
      cert !== null
        ? {
            id: cert.id,
            status: cert.status as 'ISSUED' | 'REVOKED',
            issuedAt: cert.issuedAt.toISOString(),
          }
        : null,
  };
}

/** Certificate row → the certificate DTO (verifyUrl/qrSvg supplied separately at issuance). */
export function toCertificateDto(
  cert: VmCertificate,
  extra: { verifyUrl?: string | null; qrSvg?: string | null } = {},
): CertificateDto {
  return {
    certificateId: cert.id,
    mediaSessionId: cert.mediaSessionId,
    meetingId: cert.meetingId,
    subject: {
      type: cert.subjectAccountId !== null ? 'ACCOUNT' : 'GUEST',
      accountId: cert.subjectAccountId,
      guestId: cert.subjectGuestId,
      displayName: cert.subjectDisplayName,
    },
    criteriaMet: (cert.criteriaMet ?? {}) as Record<string, unknown>,
    issuedAt: cert.issuedAt.toISOString(),
    status: cert.status as 'ISSUED' | 'REVOKED',
    revokedAt: cert.revokedAt?.toISOString() ?? null,
    revokedByAccountId: cert.revokedByAccountId,
    revokeReason: cert.revokeReason,
    verifyUrl: extra.verifyUrl ?? null,
    qrSvg: extra.qrSvg ?? null,
  };
}
