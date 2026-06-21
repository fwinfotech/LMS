import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

import type { EmailPort, EmailTemplate } from './email.port.js';

/**
 * T019 — SMTP adapter STUB (research R11). Wired by `EMAIL_TRANSPORT=smtp`
 * for later; feature 001 performs NO live sends (standing decision). Each
 * call logs `{ template, to }` metadata only and resolves — delivery failure
 * semantics (retry-once, never block the record) attach here when a real
 * transport lands with feature 016.
 */
@Injectable()
export class SmtpAdapter implements EmailPort {
  constructor(private readonly logger: Logger) {}

  private stub(template: EmailTemplate, to: string): Promise<void> {
    this.logger.warn(
      { template, to: to.toLowerCase() },
      'SMTP adapter stub — email NOT delivered (no live sends in feature 001)',
    );
    return Promise.resolve();
  }

  sendInvitation(to: string): Promise<void> {
    return this.stub('invitation', to);
  }

  sendVerification(to: string): Promise<void> {
    return this.stub('verification', to);
  }

  sendPasswordReset(to: string): Promise<void> {
    return this.stub('password_reset', to);
  }

  sendLockoutNotice(to: string): Promise<void> {
    return this.stub('lockout_notice', to);
  }

  sendSecurityNotice(to: string): Promise<void> {
    return this.stub('security_notice', to);
  }

  /** Feature 016 — no-live-send stub for a rendered notification email. */
  sendRendered(to: string): Promise<void> {
    return this.stub('notification', to);
  }
}
