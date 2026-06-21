import { Inject, Injectable } from '@nestjs/common';
import type { MediaSession } from '@repo/conferencing-db';
import { correlationId as newCorrelationId } from '@repo/conferencing-domain';

import { type AttendanceActor, AttendanceEvents } from '../audit/attendance-events.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { effectiveVerdict } from './attendance.mappers.js';
import { AttendanceService } from './attendance.service.js';
import { CertificateService } from './certificate.service.js';
import {
  CERTIFICATE_NOTIFICATION_PORT,
  type CertificateNotificationPort,
} from './certificate-notification.port.js';
import type { AttendanceFinalizeResultDto } from './dto/attendance-finalize.dto.js';

/**
 * T055 — idempotent session-attendance finalize (US8; FR-032). Derives every record
 * (preserving overrides), evaluates the completion rule, sets finalizedAt (guarded by the
 * unique upsert so concurrent finalizes converge — no double-finalize), optionally triggers
 * idempotent certificate issuance, and emits attendance.finalized (target MediaSession →
 * 009 timeline). Setting finalizedAt makes the 011 ATTENDANCE verdict port return ALLOWED;
 * issuing certificates makes the CERTIFICATE verdict satisfiable.
 */
@Injectable()
export class AttendanceFinalizeService {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly certificates: CertificateService,
    private readonly audit: AuditRecorder,
    @Inject(CERTIFICATE_NOTIFICATION_PORT)
    private readonly certificateNotifications: CertificateNotificationPort,
  ) {}

  async finalize(input: {
    session: MediaSession;
    actor: AttendanceActor;
    actorAccountId: string | null;
    issueCertificates: boolean;
    correlationId?: string;
  }): Promise<AttendanceFinalizeResultDto> {
    const corr = input.correlationId ?? newCorrelationId();

    const { records, effectiveLengthSec, effectiveLengthBasis } =
      await this.attendance.deriveSession(input.session, {
        correlationId: corr,
        finalize: true,
      });

    let presentCount = 0;
    let partialCount = 0;
    let absentCount = 0;
    for (const r of records) {
      const verdict = effectiveVerdict(r);
      if (verdict === 'PRESENT') presentCount += 1;
      else if (verdict === 'PARTIAL') partialCount += 1;
      else absentCount += 1;
    }

    let certificatesIssued = 0;
    if (input.issueCertificates) {
      const result = await this.certificates.issueForSession(
        input.session,
        input.actorAccountId,
        corr,
      );
      certificatesIssued = result.issued;
    }

    await this.audit.record(
      AttendanceEvents.finalized({
        organizationId: input.session.organizationId,
        actor: input.actor,
        mediaSessionId: input.session.id,
        recordCount: records.length,
        presentCount,
        partialCount,
        absentCount,
        correlationId: corr,
      }),
    );

    // Feature 016 (T048): per-recipient, verdict-aware follow-up AFTER the committed
    // finalize. An ABSENT (no-show) subject gets a NO_SHOW_FOLLOW_UP; a PRESENT subject
    // gets a FEEDBACK_REQUEST. Each is dedupe-keyed per (session, recipient, kind) so a
    // re-run does not double-send. The finalize path is otherwise untouched.
    for (const r of records) {
      const verdict = effectiveVerdict(r) === 'ABSENT' ? 'ABSENT' : 'PRESENT';
      await this.certificateNotifications.sessionFollowUp({
        organizationId: input.session.organizationId,
        sessionId: input.session.id,
        meetingId: input.session.meetingId,
        verdict,
        recipientAccountId: r.accountId,
        recipientGuestId: r.guestIdentityId,
        correlationId: corr,
      });
    }

    return {
      mediaSessionId: input.session.id,
      meetingId: input.session.meetingId,
      finalizedAt: new Date().toISOString(),
      recordCount: records.length,
      presentCount,
      partialCount,
      absentCount,
      certificatesIssued,
      effectiveLengthSec,
      effectiveLengthBasis,
    };
  }
}
