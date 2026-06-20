import type { Channel, ContactChannel } from './channel';
import type { DeliveryReason, DeliveryStatus } from './delivery-status';
import type { LeadTime } from './lead-time';

/**
 * 033 domain ports (Art. XII — infra behind ports, use cases pure). The repositories, the per-channel
 * NotifierPort (with a default LoggingNotifier), the TemplateRenderer, the ConsentGate, and the
 * PreferenceResolver. Concrete adapters live in `infrastructure/`.
 */

// ── Records (persistence-agnostic shapes) ──────────────────────────────────────────────────────────

export interface PreferenceRecord {
  readonly tenantId: string;
  readonly recipientId: string;
  readonly category: string;
  readonly channel: string;
  readonly enabled: boolean;
}

export interface TemplateRecord {
  readonly category: string;
  readonly locale: string;
  readonly channel: string;
  readonly titlePattern: string;
  readonly bodyPattern: string;
}

export interface DeliveryAttemptRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly recipientId: string;
  readonly notificationId: string | null;
  readonly sourceEventId: string;
  readonly category: string;
  readonly channel: string;
  readonly status: DeliveryStatus;
  readonly reason: string | null;
  readonly address: string | null;
  readonly providerMessageId: string | null;
  readonly attempts: number;
  readonly lastError: string | null;
}

export interface SuppressionRecord {
  readonly tenantId: string;
  readonly channel: string;
  readonly address: string;
  readonly reason: string;
}

export interface ReminderScheduleRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly recipientId: string;
  readonly assessmentId: string;
  readonly dueAt: Date;
  readonly leadTime: LeadTime;
  readonly fireAt: Date;
  readonly firedAt: Date | null;
}

/** A recipient's profile facts needed to render + decide channels. */
export interface RecipientProfile {
  readonly locale: string;
  readonly timezone: string;
  readonly notifyInApp: boolean;
  readonly notifyEmail: boolean;
  readonly notifyPush: boolean;
  readonly email: string | null;
  readonly emailVerified: boolean;
}

// ── Repository ports ───────────────────────────────────────────────────────────────────────────────

export interface NotificationPreferenceRepositoryPort {
  list(tenantId: string, recipientId: string): Promise<PreferenceRecord[]>;
  upsert(
    tenantId: string,
    recipientId: string,
    items: ReadonlyArray<{ category: string; channel: string; enabled: boolean }>,
  ): Promise<void>;
}

export interface NotificationTemplateRepositoryPort {
  /** Resolve a template for (category, locale, channel) with a `tenant_id = NULL` platform-default fallback. */
  resolve(
    tenantId: string,
    category: string,
    locale: string,
    channel: Channel,
  ): Promise<TemplateRecord | null>;
}

export interface DeliveryAttemptRepositoryPort {
  /** At-most-one attempt per (tenant,recipient,sourceEventId,channel): inserts on first sight, else returns existing. */
  ensure(input: {
    id: string;
    tenantId: string;
    recipientId: string;
    notificationId: string | null;
    sourceEventId: string;
    category: string;
    channel: string;
    status: DeliveryStatus;
    reason?: DeliveryReason | null;
    address?: string | null;
  }): Promise<{ record: DeliveryAttemptRecord; created: boolean }>;
  update(
    id: string,
    patch: Partial<{
      status: DeliveryStatus;
      reason: DeliveryReason | null;
      address: string | null;
      providerMessageId: string | null;
      attempts: number;
      lastError: string | null;
      notificationId: string | null;
    }>,
  ): Promise<void>;
  /** Claim queued contact-channel attempts due for sending (FOR UPDATE SKIP LOCKED). */
  claimQueued(max: number): Promise<DeliveryAttemptRecord[]>;
  findByProviderMessageId(
    tenantId: string,
    providerMessageId: string,
  ): Promise<DeliveryAttemptRecord | null>;
  /** The in-app attempt for a sourceEventId (carries the notificationId to recover render vars/type). */
  findInAppNotificationId(tenantId: string, sourceEventId: string): Promise<string | null>;
}

export interface SuppressionRepositoryPort {
  isSuppressed(tenantId: string, channel: ContactChannel, address: string): Promise<boolean>;
  upsert(tenantId: string, channel: ContactChannel, address: string, reason: string): Promise<void>;
}

export interface ReminderScheduleRepositoryPort {
  /** Idempotent plan: insert (skip on the unique conflict) the 24h/1h rows for an assessment+recipient. */
  plan(
    rows: ReadonlyArray<{
      id: string;
      tenantId: string;
      recipientId: string;
      assessmentId: string;
      dueAt: Date;
      leadTime: LeadTime;
      fireAt: Date;
    }>,
  ): Promise<void>;
  /** Claim due, un-fired reminders (fireAt <= now, firedAt IS NULL) via FOR UPDATE SKIP LOCKED. */
  claimDue(now: Date, max: number): Promise<ReminderScheduleRecord[]>;
  markFired(id: string, firedAt: Date): Promise<void>;
}

export interface RecipientProfileRepositoryPort {
  find(tenantId: string, recipientId: string): Promise<RecipientProfile | null>;
}

// ── Service ports ────────────────────────────────────────────────────────────────────────────────-─

export interface RenderedNotification {
  readonly title: string;
  readonly body: string;
}

export interface TemplateRendererPort {
  /** Render the (category, channel) template in the recipient's locale/timezone; falls back to a default. */
  render(input: {
    tenantId: string;
    category: string;
    channel: Channel;
    type: string;
    vars: Readonly<Record<string, unknown>>;
    profile: RecipientProfile;
  }): Promise<RenderedNotification>;
}

export interface ConsentGatePort {
  /** True iff the recipient has granted contact-channel consent (`contact_details`, 009). */
  isContactGranted(tenantId: string, recipientId: string): Promise<boolean>;
}

/** Delegates to 021's in-app NotificationsService.notify. */
export interface InAppNotifierPort {
  create(input: {
    tenantId: string;
    recipientId: string;
    type: string;
    title: string;
    body: string;
    data?: Record<string, unknown>;
  }): Promise<{ id: string }>;
}

export type NotifierSendResult =
  | { readonly outcome: 'sent'; readonly providerMessageId?: string }
  | { readonly outcome: 'noop' } // e.g. push with no active token — not a failure
  | { readonly outcome: 'error'; readonly transient: boolean; readonly message: string };

/** A contact-channel notifier (email/push). Default adapter is a LoggingNotifier until a vendor lands. */
export interface NotifierPort {
  readonly channel: ContactChannel;
  send(input: {
    tenantId: string;
    recipientId: string;
    address: string;
    rendered: RenderedNotification;
  }): Promise<NotifierSendResult>;
}

/** Resolves a course's enrolled learner ids for announcement fan-out (delegates to 015). */
export interface AnnouncementAudiencePort {
  organizationLearners(tenantId: string): Promise<string[]>;
  courseLearners(tenantId: string, courseId: string): Promise<string[]>;
}

/** Resolves enrolled learners with a due-dated assessment for reminder planning. */
export interface ReminderSourcePort {
  /** (assessmentId, dueAt, recipientId) tuples for upcoming due-dated assessments of enrolled learners. */
  upcoming(
    now: Date,
    horizon: Date,
  ): Promise<Array<{ tenantId: string; assessmentId: string; dueAt: Date; recipientId: string }>>;
}
