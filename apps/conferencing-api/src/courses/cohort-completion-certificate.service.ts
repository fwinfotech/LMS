import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type { AttendanceRecord } from '@repo/conferencing-db';
import { type Prisma, type PrismaClient } from '@repo/conferencing-db';

import { CertificateService } from '../attendance/certificate.service.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { CohortCompletionService } from './cohort-completion.service.js';
import { CourseEvents } from './courses-events.js';
import type { IssueCompletionCertificateResultDto } from './dto/courses.dto.js';

/**
 * Feature 037 (T018) — the REQUEST-scoped completion-certificate plane (US5/FR-005/FR-011). It
 * enforces NO-CERTIFICATE-BEFORE-COMPLETION: a completion certificate is issuable ONLY for a
 * CohortCompletion with outcome=PASSED and no prior certificate (certificateId == null). A FAILED
 * (or not-yet-finalized) learner is REFUSED 409 — there is no path to a certificate before the
 * attendance-derived completion is PASSED. It REUSES the 013 CertificateService minting (the
 * once-generated raw token stored only as its hash; the UNCHANGED public /verify/certificates/:token
 * surface) so a completion certificate verifies identically to a per-session one; the certificate
 * carries the credit value + derived grade + optional expiry on its criteriaMet (FR-011). The
 * one-time forward CohortCompletion.certificateId linkage is set in the SAME transaction (the
 * column-level append-only guard permits exactly the NULL → value transition). Idempotent: a
 * re-issue mints nothing (the standing certificate is returned). Every issuance is audited PII-free
 * (FR-009) — NEVER the raw verify token.
 */
@Injectable({ scope: Scope.REQUEST })
export class CohortCompletionCertificateService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly completions: CohortCompletionService,
    private readonly certificates: CertificateService,
    private readonly audit: AuditRecorder,
  ) {}

  async issue(
    actor: RequestActor,
    cohortId: string,
    completionId: string,
  ): Promise<IssueCompletionCertificateResultDto> {
    const { cohort, completion } = await this.completions.requireCompletion(
      actor,
      cohortId,
      completionId,
    );

    // Idempotent: an already-certified completion returns its standing certificate (mints nothing).
    if (completion.certificateId !== null) {
      return {
        completionId: completion.id,
        certificateId: completion.certificateId,
        creditValue: completion.creditValue,
        grade: completion.grade,
        certificateExpiresAt:
          completion.certificateExpiresAt === null
            ? null
            : completion.certificateExpiresAt.toISOString(),
        verifyUrl: null, // the token is only returned once, at first mint.
      };
    }

    // NO-CERTIFICATE-BEFORE-COMPLETION: a non-PASSED completion is refused (FR-005).
    if (completion.outcome !== 'PASSED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'COMPLETION_NOT_PASSED',
        'A completion certificate is issuable only for a PASSED completion',
      );
    }

    // Resolve a REPRESENTATIVE attendance record the learner attended in one of the cohort's
    // sessions, WITHOUT an existing certificate (the Certificate.attendanceRecordId @unique 1:1).
    const record = await this.representativeAttendedRecord(
      cohort.organizationId,
      cohort.id,
      completion.resolvedIdentityKey,
    );
    if (record === null) {
      // A PASSED learner must have at least one effective-PRESENT, uncertified session record;
      // if every present record already carries a per-session certificate there is no anchor.
      throw new AppException(
        HttpStatus.CONFLICT,
        'COURSE_CONFLICT',
        'No uncertified attended session record is available to anchor the completion certificate',
      );
    }

    const derivation = isDerivation(completion.derivation) ? completion.derivation : {};
    const criteriaMet = {
      kind: 'COHORT_COMPLETION',
      cohortId: cohort.id,
      creditValue: completion.creditValue,
      grade: completion.grade,
      ...(completion.certificateExpiresAt !== null
        ? { expiresAt: completion.certificateExpiresAt.toISOString() }
        : {}),
      ...(typeof derivation['sessionsTotal'] === 'number'
        ? { sessionsTotal: derivation['sessionsTotal'] }
        : {}),
      ...(typeof derivation['sessionsAttended'] === 'number'
        ? { sessionsAttended: derivation['sessionsAttended'] }
        : {}),
    } satisfies Prisma.InputJsonObject;

    const result = await this.prisma.$transaction(async (tx) => {
      const { certificate, verifyUrl } = await this.certificates.issueCompletionCertificate(tx, {
        record: {
          id: record.id,
          organizationId: record.organizationId,
          mediaSessionId: record.mediaSessionId,
          meetingId: record.meetingId,
          resolvedIdentityKey: record.resolvedIdentityKey,
          accountId: record.accountId,
          guestIdentityId: record.guestIdentityId,
          displayName: record.displayName,
        },
        criteriaMet,
        actorAccountId: actor.accountId,
        correlationId: actor.correlationId,
      });

      // The ONE-TIME forward linkage (NULL -> value); the column-level guard permits exactly this.
      await tx.cohortCompletion.update({
        where: { id: completion.id },
        data: { certificateId: certificate.id },
      });

      await this.audit.record(
        CourseEvents.completionCertificateIssued({
          organizationId: cohort.organizationId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          completionId: completion.id,
          cohortId: cohort.id,
          certificateId: certificate.id,
          creditValue: completion.creditValue,
          grade: completion.grade,
        }),
        tx,
      );

      return { certificateId: certificate.id, verifyUrl };
    });

    return {
      completionId: completion.id,
      certificateId: result.certificateId,
      creditValue: completion.creditValue,
      grade: completion.grade,
      certificateExpiresAt:
        completion.certificateExpiresAt === null
          ? null
          : completion.certificateExpiresAt.toISOString(),
      verifyUrl: result.verifyUrl,
    };
  }

  /**
   * The representative attendance record anchoring the completion certificate: a record for this
   * learner with an effective-PRESENT verdict in one of the cohort's session meetings, that has NO
   * existing certificate (the @unique attendanceRecordId 1:1). Read via the RAW global client
   * scoping by org explicitly (the 013 derivation split). null when none is available.
   */
  private async representativeAttendedRecord(
    organizationId: string,
    cohortId: string,
    resolvedIdentityKey: string,
  ): Promise<AttendanceRecord | null> {
    const sessions = await this.prisma.cohortSession.findMany({
      where: { organizationId, cohortId },
      select: { meetingId: true },
    });
    const meetingIds = sessions.map((s) => s.meetingId);
    if (meetingIds.length === 0) return null;

    const candidates = await this.prisma.attendanceRecord.findMany({
      where: {
        organizationId,
        meetingId: { in: meetingIds },
        resolvedIdentityKey,
        certificate: { is: null },
      },
      orderBy: { derivedAt: 'asc' },
    });
    for (const record of candidates) {
      const effective = record.overrideVerdict ?? record.derivedVerdict;
      if (effective === 'PRESENT') return record;
    }
    return null;
  }
}

function isDerivation(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}
