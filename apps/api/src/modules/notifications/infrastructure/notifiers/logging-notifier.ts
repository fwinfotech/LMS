import { Injectable, Logger } from '@nestjs/common';

import type { ContactChannel } from '../../domain/channel';
import type { NotifierPort, NotifierSendResult } from '../../domain/ports';

/**
 * 033 — default LoggingNotifier (research D2). Until a real vendor (SES/FCM/...) is provisioned, contact
 * channels use this adapter: it "delivers" by recording the send at info level, logging ONLY ids,
 * category, channel and status — NEVER the address or message body (Art. V/XIII, no PII in logs). The
 * port + status machine + suppression are fully exercised against it; a concrete vendor drops in behind
 * the same NotifierPort.
 */
@Injectable()
export class LoggingEmailNotifier implements NotifierPort {
  readonly channel: ContactChannel = 'email';
  private readonly logger = new Logger('notifications.email');

  async send(input: {
    tenantId: string;
    recipientId: string;
    address: string;
    rendered: { title: string; body: string };
  }): Promise<NotifierSendResult> {
    // No address / no body logged — only non-PII delivery metadata.
    this.logger.log(
      `email queued tenant=${input.tenantId} recipient=${input.recipientId} channel=email`,
    );
    return { outcome: 'sent', providerMessageId: `log-email-${input.recipientId}` };
  }
}

/**
 * 033 — default LoggingPushNotifier. Device push-token registration is owned by 032 (mobile); until a
 * token exists for the recipient the address is empty and SendOnChannel records a terminal no-address
 * attempt before ever reaching this adapter. When an address is present we log-deliver (no PII).
 */
@Injectable()
export class LoggingPushNotifier implements NotifierPort {
  readonly channel: ContactChannel = 'push';
  private readonly logger = new Logger('notifications.push');

  async send(input: {
    tenantId: string;
    recipientId: string;
    address: string;
    rendered: { title: string; body: string };
  }): Promise<NotifierSendResult> {
    if (input.address === '') return { outcome: 'noop' }; // no active device token — not a failure
    this.logger.log(
      `push queued tenant=${input.tenantId} recipient=${input.recipientId} channel=push`,
    );
    return { outcome: 'sent', providerMessageId: `log-push-${input.recipientId}` };
  }
}
