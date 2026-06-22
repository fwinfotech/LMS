import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 034 — typed, PII-free audit-event constructors for public booking + client payment
 * COLLECTION (mirrors billing-events.ts). Every booking.* event carries FACTS / ids / outcomes
 * / counts ONLY — NEVER card data, NEVER a payment PAN, NEVER a client's raw PII beyond a
 * display-name label. The actor is SYSTEM for the webhook-driven collection/confirmation path
 * and the @Public client-driven reserve/waitlist path (no member session), and ACCOUNT for the
 * admin control plane (publish / slots / no-show / late-cancel / promote). Every event flows
 * through the UNCHANGED AuditRecorder (the live 009 hash-chained store).
 */

type Actor = { actorType: 'ACCOUNT'; actorAccountId: string } | { actorType: 'SYSTEM' };

function bookingEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: Actor;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  const actorFields =
    p.actor.actorType === 'ACCOUNT'
      ? { actorType: 'ACCOUNT' as const, actorAccountId: p.actor.actorAccountId }
      : { actorType: 'SYSTEM' as const };
  return {
    organizationId: p.organizationId,
    ...actorFields,
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const BookingEvents = {
  /** A practitioner/admin published a bookable page (control plane; ACCOUNT actor). */
  pagePublished: (p: {
    organizationId: string;
    actorAccountId: string;
    pageId: string;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.page_published',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'BookablePage',
        targetId: p.pageId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'PUBLISHED' } },
    ),

  /** A practitioner/admin unpublished a bookable page. */
  pageUnpublished: (p: {
    organizationId: string;
    actorAccountId: string;
    pageId: string;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.page_unpublished',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'BookablePage',
        targetId: p.pageId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'UNPUBLISHED' } },
    ),

  /** Availability slots opened on a page (count only — never client data). */
  slotsOpened: (p: {
    organizationId: string;
    actorAccountId: string;
    pageId: string;
    count: number;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.slots_opened',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'BookablePage',
        targetId: p.pageId,
        correlationId: p.correlationId,
      },
      { newValue: { count: p.count } },
    ),

  /** An availability slot was closed. */
  slotsClosed: (p: {
    organizationId: string;
    actorAccountId: string;
    slotId: string;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.slots_closed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'AvailabilitySlot',
        targetId: p.slotId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'CANCELLED' } },
    ),

  /** A client reserved a slot (the exactly-once winner; @Public ⇒ SYSTEM actor). */
  reserved: (p: {
    organizationId: string;
    bookingId: string;
    slotId: string;
    requiresPayment: boolean;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.reserved',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Booking',
        targetId: p.bookingId,
        correlationId: p.correlationId,
      },
      { newValue: { slotId: p.slotId, requiresPayment: p.requiresPayment } },
    ),

  /** A client joined the FIFO waitlist for a taken slot (position only). */
  waitlisted: (p: {
    organizationId: string;
    waitlistEntryId: string;
    slotId: string;
    position: number;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.waitlisted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'WaitlistEntry',
        targetId: p.waitlistEntryId,
        correlationId: p.correlationId,
      },
      { newValue: { slotId: p.slotId, position: p.position } },
    ),

  /** A collection payment was PAID (webhook-driven; SYSTEM actor; kind + ids only). */
  paymentCollected: (p: {
    organizationId: string;
    bookingPaymentId: string;
    bookingId: string;
    kind: string;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.payment_collected',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'BookingPayment',
        targetId: p.bookingPaymentId,
        correlationId: p.correlationId,
      },
      { newValue: { bookingId: p.bookingId, kind: p.kind, status: 'PAID' } },
    ),

  /** A booking was CONFIRMED and its meeting minted (meeting id only). */
  confirmed: (p: {
    organizationId: string;
    actor: Actor;
    bookingId: string;
    meetingId: string;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.confirmed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Booking',
        targetId: p.bookingId,
        correlationId: p.correlationId,
      },
      { newValue: { meetingId: p.meetingId, status: 'CONFIRMED' } },
    ),

  /** A booking was cancelled (admin or system) — releases the slot. */
  cancelled: (p: {
    organizationId: string;
    actor: Actor;
    bookingId: string;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.cancelled',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Booking',
        targetId: p.bookingId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'CANCELLED' } },
    ),

  /** A no-show fee was charged (amount minor + kind only — never card data). */
  noShowCharged: (p: {
    organizationId: string;
    actorAccountId: string;
    bookingId: string;
    bookingPaymentId: string;
    amountMinor: number;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.no_show_charged',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Booking',
        targetId: p.bookingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          bookingPaymentId: p.bookingPaymentId,
          kind: 'NO_SHOW_FEE',
          amountMinor: p.amountMinor,
        },
      },
    ),

  /** A late-cancel fee was charged (amount minor + kind only). */
  lateCancelCharged: (p: {
    organizationId: string;
    actorAccountId: string;
    bookingId: string;
    bookingPaymentId: string;
    amountMinor: number;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.late_cancel_charged',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Booking',
        targetId: p.bookingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          bookingPaymentId: p.bookingPaymentId,
          kind: 'LATE_CANCEL_FEE',
          amountMinor: p.amountMinor,
        },
      },
    ),

  /** The FIFO waitlist head was promoted on a cancellation (new position state). */
  promoted: (p: {
    organizationId: string;
    actor: Actor;
    waitlistEntryId: string;
    slotId: string;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.promoted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'WaitlistEntry',
        targetId: p.waitlistEntryId,
        correlationId: p.correlationId,
      },
      { newValue: { slotId: p.slotId, status: 'PROMOTED' } },
    ),

  /**
   * An inbound collection webhook was rejected (unmappable/duplicate). For an unmappable
   * event the org is unknown, so it is recorded org-less (organizationId: null).
   */
  webhookRejected: (p: {
    organizationId: string | null;
    eventId: string;
    reason: string;
    correlationId: string;
  }): AuditEventInput =>
    bookingEvent(
      'booking.webhook_rejected',
      {
        organizationId: p.organizationId ?? '',
        actor: { actorType: 'SYSTEM' },
        targetType: 'ProcessedBookingWebhookEvent',
        targetId: p.eventId,
        correlationId: p.correlationId,
      },
      { organizationId: p.organizationId, newValue: { reason: p.reason } },
    ),
} as const;
