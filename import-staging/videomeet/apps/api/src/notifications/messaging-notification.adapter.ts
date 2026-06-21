import { Inject, Injectable } from '@nestjs/common';
import type { NotificationChannel } from '@repo/database';
import {
  MESSAGING_PORT,
  type MessagingChannel,
  type MessagingPort,
} from '../messaging/messaging.port.js';

/**
 * Feature 025 — a thin notifications-owned wrapper over MESSAGING_PORT for the SMS/WhatsApp
 * delivery legs (parity with the email-notification.adapter indirection). Keeps the messaging
 * module a leaf (no edge back to notifications) while NotificationDeliveryService routes the
 * non-EMAIL channels through one place. NO-LIVE-SEND: the bound port captures/stubs only.
 */
@Injectable()
export class MessagingNotificationAdapter {
  constructor(
    @Inject(MESSAGING_PORT) private readonly messaging: MessagingPort,
  ) {}

  /** True when this channel is routed via the messaging port (SMS / WHATSAPP). */
  handles(channel: NotificationChannel): channel is NotificationChannel & MessagingChannelName {
    return channel === 'SMS' || channel === 'WHATSAPP';
  }

  /** Send an already-rendered body to an E.164 destination on a messaging channel. */
  async send(
    channel: 'SMS' | 'WHATSAPP',
    to: string,
    rendered: { body: string; locale: string },
  ): Promise<void> {
    await this.messaging.sendRendered(channel as MessagingChannel, to, {
      body: rendered.body,
      locale: rendered.locale,
    });
  }
}

type MessagingChannelName = 'SMS' | 'WHATSAPP';
