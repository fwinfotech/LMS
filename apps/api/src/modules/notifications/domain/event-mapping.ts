import type { NotificationCategory } from './notification-category';

/**
 * 033 — pure mapping from a consumed outbox event (or the reminder firing) to the notification it raises:
 * the category (drives required/optional + preference), a stable notification `type`, the recipient, and
 * the template variables. No I/O — the subscriber resolves the recipient + payload from the envelope and
 * calls this. A `null` return = an event we do not notify on (malformed / out of scope).
 */

export interface MappedNotification {
  readonly recipientId: string;
  readonly category: NotificationCategory;
  /** Stable notification type written to the in-app `notification` row + template lookup is by category. */
  readonly type: string;
  /** Template variables interpolated into title/body patterns. */
  readonly vars: Readonly<Record<string, unknown>>;
}

/** The event types this single-owner subscriber consumes from the outbox. */
export const CONSUMED_EVENT_TYPES = [
  'LearnerEnrolled',
  'GradeCalculated',
  'CertificateIssued',
  'BadgeAwarded',
  'AnnouncementPosted',
] as const;

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/**
 * Map one event to its notification, or `null` if it is not in scope / malformed. `AnnouncementPosted`
 * is fanned out per-recipient by the subscriber (audience resolution is I/O), so it is NOT mapped here;
 * the announcement path calls `mapAnnouncement` per recipient instead.
 */
export const mapEvent = (
  eventType: string,
  payload: Readonly<Record<string, unknown>>,
): MappedNotification | null => {
  switch (eventType) {
    case 'LearnerEnrolled': {
      const recipientId = str(payload.learnerId);
      const courseId = str(payload.courseId);
      if (recipientId === undefined) return null;
      return {
        recipientId,
        category: 'enrollment_deadlines',
        type: 'enrollment.enrolled',
        vars: { courseId: courseId ?? '' },
      };
    }
    case 'GradeCalculated': {
      const recipientId = str(payload.learnerId) ?? str(payload.recipientId);
      if (recipientId === undefined) return null;
      return {
        recipientId,
        category: 'certificates_grades',
        type: 'grade.available',
        vars: {
          score: payload.score ?? null,
          maxScore: payload.maxScore ?? null,
          courseId: str(payload.courseId) ?? '',
        },
      };
    }
    case 'CertificateIssued': {
      const recipientId = str(payload.learnerId) ?? str(payload.recipientId);
      const courseId = str(payload.courseId);
      if (recipientId === undefined) return null;
      return {
        recipientId,
        category: 'certificates_grades',
        type: 'certificate.issued',
        vars: { certificateId: str(payload.certificateId) ?? '', courseId: courseId ?? '' },
      };
    }
    case 'BadgeAwarded': {
      const recipientId = str(payload.learnerId) ?? str(payload.recipientId);
      if (recipientId === undefined) return null;
      return {
        recipientId,
        category: 'badges',
        type: 'badge.awarded',
        vars: { badge: str(payload.badge) ?? '', sourceId: str(payload.sourceId) ?? '' },
      };
    }
    default:
      return null;
  }
};

/** A single announcement recipient's notification (fan-out target). */
export const mapAnnouncement = (
  recipientId: string,
  vars: { title: string; body: string; announcementId: string },
): MappedNotification => ({
  recipientId,
  category: 'announcements',
  type: 'announcement.posted',
  vars,
});

/** A deadline-approaching reminder notification (raised by the firing tick). */
export const mapReminder = (
  recipientId: string,
  vars: { assessmentId: string; dueAt: string; leadTime: string },
): MappedNotification => ({
  recipientId,
  category: 'enrollment_deadlines',
  type: 'deadline.approaching',
  vars,
});
