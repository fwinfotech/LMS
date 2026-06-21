import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

import type { MessagingChannel, MessagingPort } from './messaging.port.js';

/**
 * Feature 025 — the SMS/WhatsApp provider adapter STUB (the SmtpAdapter analogue). Wired by
 * `MESSAGING_TRANSPORT=twilio|gupshup` for later; this feature performs NO live sends
 * (standing decision). Each call logs `{ channel }` metadata only and resolves — nothing is
 * transmitted. A LIVE provider wiring (+ India DLT / WhatsApp Business template registration)
 * is a follow-up; it attaches here with no interface change.
 */
@Injectable()
export class ProviderStubAdapter implements MessagingPort {
  constructor(private readonly logger: Logger) {}

  sendRendered(channel: MessagingChannel): Promise<void> {
    // Metadata only — never the destination number or the body.
    this.logger.warn(
      { channel },
      'messaging provider stub — NOT delivered (no live sends in feature 025)',
    );
    return Promise.resolve();
  }
}
