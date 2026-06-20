import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import type {
  MessagingChannel,
  MessagingMessage,
  MessagingPort,
  RenderedMessage,
} from './messaging.port.js';

/**
 * Feature 025 — in-memory outbox for dev/tests (the DevMailboxAdapter analogue). Captures
 * `{ channel, to, body, locale, sentAt }` so tests + the dev-only inspector can read what
 * "would have been sent". NO-LIVE-SEND: nothing is transmitted.
 *
 * Logs ONLY `{ channel, locale }` metadata — NEVER the destination number or the body in
 * clear (FR-004 PII-minimization; the dev mailbox precedent logs metadata only).
 */
@Injectable()
export class DevOutboxAdapter implements MessagingPort {
  private readonly outbox: MessagingMessage[] = [];

  constructor(private readonly logger: Logger) {}

  get messages(): readonly MessagingMessage[] {
    return this.outbox;
  }

  messagesTo(to: string): readonly MessagingMessage[] {
    return this.outbox.filter((m) => m.to === to);
  }

  messagesOn(channel: MessagingChannel): readonly MessagingMessage[] {
    return this.outbox.filter((m) => m.channel === channel);
  }

  clear(): void {
    this.outbox.length = 0;
  }

  sendRendered(
    channel: MessagingChannel,
    to: string,
    rendered: RenderedMessage,
  ): Promise<void> {
    this.outbox.push({
      channel,
      to,
      body: rendered.body,
      locale: rendered.locale,
      sentAt: new Date().toISOString(),
    });
    // Metadata only — never the destination number or the body (FR-004).
    this.logger.debug(
      { channel, locale: rendered.locale },
      'dev outbox captured rendered message (NO-LIVE-SEND)',
    );
    return Promise.resolve();
  }
}
