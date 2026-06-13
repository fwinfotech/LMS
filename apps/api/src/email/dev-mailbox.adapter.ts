import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import type {
  EmailMessage,
  EmailPort,
  EmailTemplate,
  RenderedEmail,
} from './email.port.js';

/**
 * T019 — in-memory mailbox for dev/tests (research R11). Logs ONLY
 * `{ template, to }` metadata — tokens never reach logs (FR-043). Tests and
 * the dev-only controller read the captured messages.
 */
@Injectable()
export class DevMailboxAdapter implements EmailPort {
  private readonly mailbox: EmailMessage[] = [];

  constructor(private readonly logger: Logger) {}

  get messages(): readonly EmailMessage[] {
    return this.mailbox;
  }

  messagesTo(to: string): readonly EmailMessage[] {
    const needle = to.toLowerCase();
    return this.mailbox.filter((m) => m.to === needle);
  }

  lastTo(to: string, template?: EmailTemplate): EmailMessage | undefined {
    const candidates = this.messagesTo(to).filter(
      (m) => template === undefined || m.template === template,
    );
    return candidates[candidates.length - 1];
  }

  clear(): void {
    this.mailbox.length = 0;
  }

  private capture(
    template: EmailTemplate,
    to: string,
    data: Record<string, string>,
  ): Promise<void> {
    this.mailbox.push({
      template,
      to: to.toLowerCase(),
      data,
      sentAt: new Date().toISOString(),
    });
    // Metadata only — never the data payload (FR-043).
    this.logger.debug({ template, to: to.toLowerCase() }, 'dev mailbox captured email');
    return Promise.resolve();
  }

  sendInvitation(
    to: string,
    data: { organizationName: string; role: string; token: string; expiresAt: string },
  ): Promise<void> {
    return this.capture('invitation', to, data);
  }

  sendVerification(to: string, data: { token: string }): Promise<void> {
    return this.capture('verification', to, data);
  }

  sendPasswordReset(to: string, data: { token: string }): Promise<void> {
    return this.capture('password_reset', to, data);
  }

  sendLockoutNotice(to: string, data: { lockedUntil: string }): Promise<void> {
    return this.capture('lockout_notice', to, data);
  }

  sendSecurityNotice(to: string, data: { notice: string }): Promise<void> {
    return this.capture('security_notice', to, data);
  }

  /**
   * Feature 016 — capture an already-rendered notification email. The body IS
   * data (a rendered notice), so only `{ template, to, locale }` reach the logs
   * (FR-006/SC-006) — never the subject/body in clear.
   */
  sendRendered(to: string, rendered: RenderedEmail): Promise<void> {
    this.mailbox.push({
      template: 'notification',
      to: to.toLowerCase(),
      data: {
        subject: rendered.subject,
        body: rendered.body,
        locale: rendered.locale,
      },
      sentAt: new Date().toISOString(),
    });
    // Metadata only — never the subject/body (FR-006).
    this.logger.debug(
      { template: 'notification', to: to.toLowerCase(), locale: rendered.locale },
      'dev mailbox captured rendered notification',
    );
    return Promise.resolve();
  }
}
