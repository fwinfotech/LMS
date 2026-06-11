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
  | 'security_notice';

export interface EmailMessage {
  readonly template: EmailTemplate;
  readonly to: string;
  /** Template data — may carry raw tokens (the email IS the delivery channel); never logged (FR-043). */
  readonly data: Readonly<Record<string, string>>;
  readonly sentAt: string;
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
}

export const EMAIL_PORT = Symbol('EMAIL_PORT');
