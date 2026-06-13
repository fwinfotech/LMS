import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

/**
 * T017 — certificate-ready + session-follow-up delivery seam (NEW for feature 016;
 * 013-adjacent). 013 has NO delivery seam today, so this feature ADDS one: a port +
 * default logging adapter + a call after the committed certificate issuance / the
 * committed attendance finalize. Certificate issuance + finalize are untouched.
 * Feature 016 binds the real CertificateNotificationAdapter via `useExisting`.
 */
export interface CertificateReadyIntent {
  readonly organizationId: string;
  readonly certificateId: string;
  readonly sessionId: string;
  readonly meetingId: string;
  /** The subject the certificate was issued to (recipient resolution). */
  readonly subjectAccountId?: string | null | undefined;
  readonly subjectGuestId?: string | null | undefined;
  readonly correlationId: string;
}

/** A per-recipient, verdict-aware follow-up after a committed finalize. */
export interface SessionFollowUpIntent {
  readonly organizationId: string;
  readonly sessionId: string;
  readonly meetingId: string;
  /** PRESENT verdicts get a FEEDBACK_REQUEST; absent (no-show) get a NO_SHOW_FOLLOW_UP. */
  readonly verdict: 'PRESENT' | 'ABSENT';
  readonly recipientAccountId?: string | null | undefined;
  readonly recipientGuestId?: string | null | undefined;
  readonly correlationId: string;
}

export interface CertificateNotificationPort {
  certificateReady(intent: CertificateReadyIntent): Promise<void>;
  sessionFollowUp(intent: SessionFollowUpIntent): Promise<void>;
}

export const CERTIFICATE_NOTIFICATION_PORT = Symbol(
  'CERTIFICATE_NOTIFICATION_PORT',
);

/** Default binding: logs the intent only — no live delivery (feature 016 seam). */
@Injectable()
export class LoggingCertificateNotificationAdapter
  implements CertificateNotificationPort
{
  constructor(private readonly logger: Logger) {}

  async certificateReady(intent: CertificateReadyIntent): Promise<void> {
    this.logger.log(
      {
        certificateNotification: 'certificate_ready',
        organizationId: intent.organizationId,
        certificateId: intent.certificateId,
        correlationId: intent.correlationId,
      },
      'certificate ready notice intent (no send — feature 016 seam)',
    );
  }

  async sessionFollowUp(intent: SessionFollowUpIntent): Promise<void> {
    this.logger.log(
      {
        certificateNotification: 'session_follow_up',
        organizationId: intent.organizationId,
        sessionId: intent.sessionId,
        verdict: intent.verdict,
        correlationId: intent.correlationId,
      },
      'session follow-up notice intent (no send — feature 016 seam)',
    );
  }
}
