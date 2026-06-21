import type { NotificationChannel } from '@repo/database';
import { DevOutboxAdapter } from '../src/messaging/dev-outbox.adapter.js';
import { NotificationDeliveryService } from '../src/notifications/notification-delivery.service.js';
import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * Feature 025 — multichannel test fixtures + helpers. REST wrappers for the contact opt-in +
 * channel-policy surfaces, a direct delivery driver (the singleton NotificationDeliveryService,
 * NOT a full HTTP flow), and dev-outbox assertion helpers (the outbox captures metadata + the
 * body — never transmits).
 */

// --- REST wrappers (admin opt-in + channel policy) ---------------------------

export async function putContact(
  h: Harness,
  orgId: string,
  token: string,
  body: {
    accountId?: string;
    guestIdentityId?: string;
    phoneE164?: string;
    whatsappE164?: string;
    optInSms: boolean;
    optInWhatsapp: boolean;
  },
) {
  return api(h, 'PUT', `/orgs/${orgId}/notifications/contacts`, { token, body });
}

export async function listContacts(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/notifications/contacts`, { token });
}

export async function optOutContact(
  h: Harness,
  orgId: string,
  token: string,
  subject: { accountId?: string; guestIdentityId?: string },
) {
  const qs = new URLSearchParams(
    Object.entries(subject).filter(([, v]) => v !== undefined) as [string, string][],
  ).toString();
  return api(h, 'DELETE', `/orgs/${orgId}/notifications/contacts?${qs}`, { token });
}

export async function getChannelPolicy(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/notifications/channel-policy`, { token });
}

export async function putChannelPolicy(
  h: Harness,
  orgId: string,
  token: string,
  channelsByKind: Record<string, string[]>,
) {
  return api(h, 'PUT', `/orgs/${orgId}/notifications/channel-policy`, {
    token,
    body: { channelsByKind },
  });
}

// --- direct delivery driver --------------------------------------------------

/** Drive the channel-aware delivery heart directly for one account recipient. */
export async function deliverReminder(
  h: Harness,
  org: TestOrg,
  options: {
    occurrenceId?: string;
    accountId: string;
    offsetMinutes?: number;
    correlationId?: string;
  },
): Promise<void> {
  const delivery = h.app.get(NotificationDeliveryService);
  await delivery.deliver({
    organizationId: org.orgId,
    kind: 'MEETING_REMINDER',
    sourceRef: `occurrence:${options.occurrenceId ?? 'occ-1'}`,
    recipients: [
      {
        email: `${options.accountId}@recipients.test`,
        accountId: options.accountId,
        displayName: 'Recipient',
      },
    ],
    offsetMinutes: options.offsetMinutes ?? 1440,
    placeholders: { meetingTitle: 'Therapy session' },
    correlationId: options.correlationId ?? 'cid-025',
  });
}

// --- dev-outbox assertions ---------------------------------------------------

export function devOutbox(h: Harness): DevOutboxAdapter {
  return h.app.get(DevOutboxAdapter);
}

export function outboxOn(h: Harness, channel: 'SMS' | 'WHATSAPP') {
  return devOutbox(h).messagesOn(channel);
}

export function clearOutbox(h: Harness): void {
  devOutbox(h).clear();
}

// --- direct log assertions ---------------------------------------------------

export async function logRowsFor(
  h: Harness,
  orgId: string,
  channel: NotificationChannel,
) {
  return h.prisma.notificationLog.findMany({
    where: { organizationId: orgId, channel },
    orderBy: { createdAt: 'asc' },
  });
}
