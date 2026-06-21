import { createHmac, randomUUID } from 'node:crypto';
import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * T065 — feature 016 notification test fixtures + helpers. REST wrappers for the
 * owned surfaces, direct seeds for a meeting + occurrence + attendance recipients,
 * a signed-webhook builder, and dev-mailbox assertion helpers (the dev mailbox
 * captures `notification` template messages with metadata + subject/body in `data`).
 */

// --- REST wrappers -----------------------------------------------------------

export async function getTemplates(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/notifications/templates`, { token });
}

export async function putTemplate(
  h: Harness,
  orgId: string,
  token: string,
  kind: string,
  state: string,
  locale: string,
  body: { subject: string; body: string },
) {
  return api(
    h,
    'PUT',
    `/orgs/${orgId}/notifications/templates/${kind}/${state}/${locale}`,
    { token, body },
  );
}

export async function deleteTemplate(
  h: Harness,
  orgId: string,
  token: string,
  kind: string,
  state: string,
  locale: string,
) {
  return api(
    h,
    'DELETE',
    `/orgs/${orgId}/notifications/templates/${kind}/${state}/${locale}`,
    { token },
  );
}

export async function getLeadTimes(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/notifications/lead-times`, { token });
}

export async function putLeadTimes(
  h: Harness,
  orgId: string,
  token: string,
  offsetsMinutes: number[],
) {
  return api(h, 'PUT', `/orgs/${orgId}/notifications/lead-times`, {
    token,
    body: { offsetsMinutes },
  });
}

export async function getLog(
  h: Harness,
  orgId: string,
  token: string,
  query = '',
) {
  return api(h, 'GET', `/orgs/${orgId}/notifications/log${query}`, { token });
}

export async function getLogEntry(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
) {
  return api(h, 'GET', `/orgs/${orgId}/notifications/log/${id}`, { token });
}

export async function postNotificationWebhook(
  h: Harness,
  provider: string,
  body: unknown,
  signature: string,
) {
  return api(h, 'POST', `/notifications/webhooks/${provider}`, {
    body,
    headers: { 'x-webhook-signature': signature },
  });
}

// --- direct seeds ------------------------------------------------------------

export interface SeededMeeting {
  meetingId: string;
  occurrenceId: string;
  mediaSessionId: string;
}

/** Seed a one-off meeting + occurrence owned by the org owner. */
export async function seedMeeting(
  h: Harness,
  org: TestOrg,
  options: { title?: string; startsAt?: Date } = {},
): Promise<SeededMeeting> {
  const startsAt = options.startsAt ?? new Date(Date.now() + 86_400_000);
  const meeting = await h.prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      type: 'SCHEDULED',
      status: 'SCHEDULED',
      title: options.title ?? 'Therapy session',
      timezone: 'Asia/Kolkata',
      durationMinutes: 60,
      hostAccountId: org.owner.accountId,
      createdByAccountId: org.owner.accountId,
    },
  });
  const occurrence = await h.prisma.meetingOccurrence.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      sequence: 0,
      startsAt,
      durationMinutes: 60,
      timezone: 'Asia/Kolkata',
      status: 'SCHEDULED',
    },
  });
  const session = await h.prisma.mediaSession.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      roomName: `room-${randomUUID().slice(0, 8)}`,
    },
  });
  return {
    meetingId: meeting.id,
    occurrenceId: occurrence.id,
    mediaSessionId: session.id,
  };
}

/** Seed a guest identity scoped to a meeting (a participant recipient). */
export async function seedGuestParticipant(
  h: Harness,
  org: TestOrg,
  meetingId: string,
  displayName = 'Guest Participant',
): Promise<string> {
  const auth = await h.prisma.guestJoinAuthorization.create({
    data: {
      organizationId: org.orgId,
      meetingRef: meetingId,
      expiresAt: new Date(Date.now() + 86_400_000),
      createdByAccountId: org.owner.accountId,
    },
  });
  const guest = await h.prisma.guestIdentity.create({
    data: {
      organizationId: org.orgId,
      joinAuthorizationId: auth.id,
      meetingRef: meetingId,
      displayName,
    },
  });
  return guest.id;
}

// --- delivery driver (the bound adapters, without driving full HTTP flows) ---

/** Access a bound provider/service from the booted app. */
export async function getService<T>(
  h: Harness,
  modulePath: string,
  exportName: string,
): Promise<T> {
  const mod = (await import(modulePath)) as Record<string, unknown>;
  const ctor = mod[exportName] as new (...args: never[]) => T;
  return h.app.get<T>(ctor);
}

// --- signed webhook ----------------------------------------------------------

/**
 * Build the signed notification webhook body + the HMAC signature the controller
 * verifies (over the canonical JSON re-serialization). The secret default mirrors
 * NOTIFICATION_WEBHOOK_SECRET.
 */
export function buildSignedNotificationWebhook(
  payload: {
    event: 'delivered' | 'bounced' | 'failed';
    providerMessageId: string;
    occurredAt: string;
    reason?: string;
  },
  secret = process.env['NOTIFICATION_WEBHOOK_SECRET'] ??
    'notification-webhook-secret-dev',
): { body: typeof payload; signature: string } {
  const rawBody = JSON.stringify(payload);
  const signature = createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex');
  return { body: payload, signature };
}

// --- dev-mailbox assertions --------------------------------------------------

/** All captured notification messages (template 'notification'). */
export function notificationMessages(h: Harness) {
  return h.mailbox.messages.filter((m) => m.template === 'notification');
}
