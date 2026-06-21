/**
 * T019 — EmailPort (research R11). Delivery is fire-and-forget; failures
 * never block the underlying record (spec Assumptions). No live sends happen
 * in feature 001 (standing decision) — the dev adapter captures in memory
 * and the SMTP adapter is an env-wired stub.
 */

export type EmailTemplate =
  | 'invitation'
  | 'verification'
  | 'password_reset'
  | 'lockout_notice'
  | 'security_notice'
  // Feature 016 — a generic already-rendered notification email (subject+body+locale).
  | 'notification';

export interface EmailMessage {
  readonly template: EmailTemplate;
  readonly to: string;
  /** Template data — may carry raw tokens (the email IS the delivery channel); never logged (FR-043). */
  readonly data: Readonly<Record<string, string>>;
  readonly sentAt: string;
}

/**
 * T018 (feature 016, ADDITIVE) — a single GENERIC method for already-rendered
 * notification email (a subject+body pair in a resolved locale). Notifications
 * render their own subject/body, so a generic method fits without contorting the
 * identity templates above. NO-LIVE-SEND: the dev adapter captures metadata only;
 * the SMTP adapter is a no-live-send stub.
 */
export interface RenderedEmail {
  readonly subject: string;
  readonly body: string;
  readonly locale: string;
}

export interface EmailPort {
  sendInvitation(
    to: string,
    data: { organizationName: string; role: string; token: string; expiresAt: string },
  ): Promise<void>;
  sendVerification(to: string, data: { token: string }): Promise<void>;
  sendPasswordReset(to: string, data: { token: string }): Promise<void>;
  sendLockoutNotice(to: string, data: { lockedUntil: string }): Promise<void>;
  sendSecurityNotice(to: string, data: { notice: string }): Promise<void>;
  sendRendered(to: string, rendered: RenderedEmail): Promise<void>;
}

export const EMAIL_PORT = Symbol('EMAIL_PORT');
