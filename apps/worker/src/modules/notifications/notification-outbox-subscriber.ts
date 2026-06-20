import { randomUUID } from 'node:crypto';

import { getClient } from '@repo/database';
import { type EventEnvelope, runOnce } from '@repo/jobs';

/**
 * 033 — NotificationOutboxSubscriber (Art. VII/XIV — the single event→notification owner). The worker
 * process owns the outbox relay + single-owner event bus; this subscriber consumes the six in-scope event
 * types and turns each into one in-app notification per recipient (committed first, never blocked) plus a
 * `queued` per-channel DeliveryAttempt for the contact channels the recipient is eligible for. The whole
 * fan-out runs inside `runOnce(messageId = <outbox row id>, 'notifications', …)`, so a redelivered/retried
 * envelope short-circuits with `ran: false` — no duplicate notification, no duplicate enqueue (INV-1).
 *
 * Each per-channel attempt also carries the deterministic dedup key (the unique
 * (tenant,recipient,sourceEventId,channel)), so even a redelivery that slips past `runOnce` inserts no
 * second attempt. The authoritative, unit-tested pipeline lives in `apps/api/src/modules/notifications`
 * (HandleDomainEvent/SendOnChannel); this subscriber is the self-contained worker orchestration mirroring
 * the established `course-completed` subscriber, so the worker needs no cross-app import.
 */

type DbClient = ReturnType<typeof getClient>;

const isP2002 = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

const REQUIRED = new Set([
  'security_account',
  'certificates_grades',
  'enrollment_deadlines',
  'announcements',
]);

interface Mapped {
  readonly recipientId: string;
  readonly category: string;
  readonly type: string;
  readonly vars: Record<string, unknown>;
}

/** Pure event → notification mapping (mirrors the api domain `event-mapping`). */
const mapEvent = (eventType: string, payload: Record<string, unknown>): Mapped | null => {
  switch (eventType) {
    case 'LearnerEnrolled': {
      const recipientId = str(payload.learnerId);
      if (recipientId === undefined) return null;
      return {
        recipientId,
        category: 'enrollment_deadlines',
        type: 'enrollment.enrolled',
        vars: { courseId: str(payload.courseId) ?? '' },
      };
    }
    case 'GradeCalculated': {
      const recipientId = str(payload.learnerId) ?? str(payload.recipientId);
      if (recipientId === undefined) return null;
      return {
        recipientId,
        category: 'certificates_grades',
        type: 'grade.available',
        vars: { courseId: str(payload.courseId) ?? '' },
      };
    }
    case 'CertificateIssued': {
      const recipientId = str(payload.learnerId) ?? str(payload.recipientId);
      if (recipientId === undefined) return null;
      return {
        recipientId,
        category: 'certificates_grades',
        type: 'certificate.issued',
        vars: { certificateId: str(payload.certificateId) ?? '' },
      };
    }
    case 'BadgeAwarded': {
      const recipientId = str(payload.learnerId) ?? str(payload.recipientId);
      if (recipientId === undefined) return null;
      return {
        recipientId,
        category: 'badges',
        type: 'badge.awarded',
        vars: { badge: str(payload.badge) ?? '' },
      };
    }
    default:
      return null;
  }
};

const defaultCopy = (
  type: string,
  vars: Record<string, unknown>,
): { title: string; body: string } => {
  switch (type) {
    case 'enrollment.enrolled':
      return { title: 'You have been enrolled', body: 'You now have access to a new course.' };
    case 'grade.available':
      return { title: 'A grade is available', body: 'Your grade is now available to view.' };
    case 'certificate.issued':
      return {
        title: 'Your certificate is ready',
        body: 'A certificate has been issued for your completed course.',
      };
    case 'badge.awarded':
      return {
        title: 'You earned a badge',
        body: `You earned the ${String(vars.badge ?? '')} badge. Keep it up!`,
      };
    case 'announcement.posted':
      return { title: String(vars.title ?? 'Announcement'), body: String(vars.body ?? '') };
    default:
      return { title: 'Notification', body: '' };
  }
};

/** Resolve the recipient's per-channel master switches (default-on if no profile). */
const masterSwitches = async (
  db: DbClient,
  tenantId: string,
  recipientId: string,
): Promise<{ inApp: boolean; email: boolean; push: boolean }> => {
  const acct = await db.account.findFirst({
    where: { id: recipientId, tenantId },
    select: { profile: { select: { notifyInApp: true, notifyEmail: true, notifyPush: true } } },
  });
  const p = acct?.profile;
  return {
    inApp: p?.notifyInApp ?? true,
    email: p?.notifyEmail ?? true,
    push: p?.notifyPush ?? true,
  };
};

/** Whether an OPTIONAL category is muted on a contact channel (required categories are never muted). */
const optionalMuted = async (
  db: DbClient,
  tenantId: string,
  recipientId: string,
  category: string,
  channel: string,
): Promise<boolean> => {
  const pref = await db.notificationPreference.findUnique({
    where: {
      tenantId_recipientId_category_channel: { tenantId, recipientId, category, channel },
    },
    select: { enabled: true },
  });
  return pref !== null && pref.enabled === false;
};

/** Create the in-app notification (idempotent via its in_app DeliveryAttempt) + queue contact channels. */
export const deliverNotification = async (
  db: DbClient,
  tenantId: string,
  sourceEventId: string,
  mapped: Mapped,
): Promise<void> => {
  const required = REQUIRED.has(mapped.category);
  const master = await masterSwitches(db, tenantId, mapped.recipientId);

  // (1) in-app, committed first (INV-2). Required categories always create it; optional respects in_app
  // master switch. Idempotency-keyed on the in_app DeliveryAttempt.
  if (required || master.inApp) {
    const inAppKey = {
      tenantId,
      recipientId: mapped.recipientId,
      sourceEventId,
      channel: 'in_app',
    };
    try {
      const attempt = await db.deliveryAttempt.create({
        data: {
          id: randomUUID(),
          ...inAppKey,
          category: mapped.category,
          status: 'queued',
        },
      });
      const copy = defaultCopy(mapped.type, mapped.vars);
      const notif = await db.notification.create({
        data: {
          id: randomUUID(),
          tenantId,
          recipientId: mapped.recipientId,
          type: mapped.type,
          title: copy.title,
          body: copy.body,
          data: mapped.vars as object,
        },
      });
      await db.deliveryAttempt.update({
        where: { id: attempt.id },
        data: { status: 'delivered', notificationId: notif.id },
      });
    } catch (e) {
      if (!isP2002(e)) throw e; // already delivered for this (recipient, event) — idempotent no-op
    }
  }

  // (2) contact channels — record a `queued` attempt for the worker send-loop. Required categories ignore
  // stored opt-outs but still respect the per-channel master switch; optional channels respect both.
  for (const channel of ['email', 'push'] as const) {
    const masterOn = channel === 'email' ? master.email : master.push;
    if (!masterOn) continue;
    if (
      !required &&
      (await optionalMuted(db, tenantId, mapped.recipientId, mapped.category, channel))
    )
      continue;
    try {
      await db.deliveryAttempt.create({
        data: {
          id: randomUUID(),
          tenantId,
          recipientId: mapped.recipientId,
          sourceEventId,
          category: mapped.category,
          channel,
          status: 'queued',
        },
      });
    } catch (e) {
      if (!isP2002(e)) throw e; // attempt already queued for this (recipient, event, channel)
    }
  }
};

/** Resolve announcement recipients (whole-org active accounts or a course's active learners). */
const announcementRecipients = async (
  db: DbClient,
  tenantId: string,
  audienceType: string,
  courseId: string | null,
): Promise<string[]> => {
  if (audienceType === 'course' && courseId !== null) {
    const rows = await db.enrollment.findMany({
      where: { tenantId, courseId, status: 'active' },
      select: { learnerId: true },
    });
    return [...new Set(rows.map((r) => r.learnerId))];
  }
  const rows = await db.account.findMany({
    where: { tenantId, deletedAt: null, status: 'active' },
    select: { id: true },
  });
  return rows.map((r) => r.id);
};

/**
 * The single-owner notifications subscriber. Wrapped in `runOnce` so the whole fan-out is effectively-once
 * per outbox envelope; the dedup messageId is the relay-stamped correlationId (the outbox row id), or the
 * aggregateId for a direct dispatch.
 */
export const handleNotificationEvent =
  (db: DbClient = getClient('primary')) =>
  async (envelope: EventEnvelope): Promise<void> => {
    const { tenantId, eventType, payload } = envelope;
    if (tenantId === undefined) return;
    const messageId = envelope.correlationId ?? envelope.aggregateId;

    await runOnce(
      messageId,
      'notifications',
      async () => {
        if (eventType === 'AnnouncementPosted') {
          const announcementId = str(payload.announcementId);
          if (announcementId === undefined) return;
          const audienceType = str(payload.audienceType) ?? 'organization';
          const courseId = str(payload.courseId) ?? null;
          const recipients = await announcementRecipients(db, tenantId, audienceType, courseId);
          for (const recipientId of recipients) {
            await deliverNotification(
              db,
              tenantId,
              `announcement:${announcementId}:${recipientId}`,
              {
                recipientId,
                category: 'announcements',
                type: 'announcement.posted',
                vars: {
                  title: str(payload.title) ?? '',
                  body: str(payload.body) ?? '',
                  announcementId,
                },
              },
            );
          }
          return;
        }

        const mapped = mapEvent(eventType, payload);
        if (mapped === null) return; // not in scope / malformed
        await deliverNotification(db, tenantId, `event:${messageId}:${mapped.recipientId}`, mapped);
      },
      db,
    );
  };
