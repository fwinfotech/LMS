import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import { correlationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { BookingEvents } from './booking-events.js';
import { BookingMeetingMinter } from './booking-meeting-minter.js';
import {
  bookingWebhookEventSchema,
  type BookingWebhookEvent,
} from './dto/booking.dto.js';
import { BookingWebhookSigner } from './payment-processor.binding.js';

export interface BookingWebhookResult {
  received: boolean;
  applied: boolean;
  eventId: string;
}

/** Booking collection-webhook event types (DISJOINT names from the SaaS pipeline). */
const PAYMENT_SUCCEEDED = 'PAYMENT_SUCCEEDED';
const PAYMENT_FAILED = 'PAYMENT_FAILED';

/**
 * Feature 034 — the SINGLETON, fail-closed, exactly-once collection-webhook pipeline (FR-002).
 * NON-request-scoped: raw @Inject(PRISMA); it mints the meeting DIRECTLY via raw PRISMA +
 * BookingMeetingMinter in the confirm tx (the materialization.sweeper precedent — the
 * request-scoped MeetingsService MUST NOT be injected here).
 *
 * Pipeline: (1) verify the SEPARATE booking signature (fail-closed); (2) parse + Zod-validate
 * (rejects malformed/extra-field bodies); (3) map to the BookingPayment by processorOrderRef
 * (NEVER by subscriptionRef — the two pipelines are disjoint); (4) insert
 * ProcessedBookingWebhookEvent (unique(processor,eventId)) in ONE tx; (5) on PAYMENT_SUCCEEDED
 * set BookingPayment PAID + Booking CONFIRMED + mint the meeting + audit. A duplicate
 * (processor,eventId) OR a duplicate processorPaymentRef ⇒ P2002 ⇒ idempotent no-op.
 */
@Injectable()
export class BookingWebhooksService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly signer: BookingWebhookSigner,
    private readonly minter: BookingMeetingMinter,
    private readonly audit: AuditRecorder,
  ) {}

  async handle(
    processorName: string,
    rawBody: string,
    signatureHeader: string,
  ): Promise<BookingWebhookResult> {
    if (processorName !== 'razorpay') {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Unknown processor');
    }

    // (1) Signature — fail-closed before any collection logic (the SEPARATE booking secret).
    if (!this.signer.verify(rawBody, signatureHeader)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_WEBHOOK_VALIDATION_FAILED',
        'Invalid booking webhook signature',
      );
    }

    // (2) Parse + Zod-validate (rejects malformed / extra-field payloads).
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_WEBHOOK_VALIDATION_FAILED',
        'Malformed booking webhook body',
      );
    }
    const validation = bookingWebhookEventSchema.safeParse(parsed);
    if (!validation.success) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_WEBHOOK_VALIDATION_FAILED',
        'Booking webhook payload failed validation',
      );
    }
    const event = validation.data;
    const cid = correlationId();

    // (3) Map to the BookingPayment by processorOrderRef (NEVER a client-supplied org id, and
    // NEVER the SaaS subscriptionRef — the two pipelines never cross-map).
    const payment = await this.prisma.bookingPayment.findFirst({
      where: { processorOrderRef: event.payload.orderRef },
      include: { booking: { include: { page: true } } },
    });
    if (payment === null) {
      await this.audit.record(
        BookingEvents.webhookRejected({
          organizationId: null,
          eventId: event.id,
          reason: 'unmappable',
          correlationId: cid,
        }),
      );
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Booking webhook could not be mapped to a payment',
      );
    }

    // (5) Exactly-once apply in one transaction.
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The unique (processor, eventId) row is the exactly-once primitive.
        await tx.processedBookingWebhookEvent.create({
          data: {
            processor: processorName,
            eventId: event.id,
            eventType: event.type,
            organizationId: payment.organizationId,
            bookingId: payment.bookingId,
            bookingPaymentId: payment.id,
            correlationId: cid,
          },
        });

        await this.applyEffect(tx, event, payment, cid);

        return { received: true, applied: true, eventId: event.id };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Duplicate (processor,eventId) OR duplicate processorPaymentRef — already applied;
        // idempotent no-op. Exactly-once holds (FR-002).
        return { received: true, applied: false, eventId: event.id };
      }
      throw error;
    }
  }

  private async applyEffect(
    tx: Prisma.TransactionClient,
    event: BookingWebhookEvent,
    payment: Prisma.BookingPaymentGetPayload<{
      include: { booking: { include: { page: true } } };
    }>,
    cid: string,
  ): Promise<void> {
    if (event.type === PAYMENT_FAILED) {
      await tx.bookingPayment.update({
        where: { id: payment.id },
        data: { status: 'FAILED' },
      });
      return;
    }
    if (event.type !== PAYMENT_SUCCEEDED) {
      // An unrecognized type is recorded as processed (exactly-once) but applies nothing.
      return;
    }

    // PAYMENT_SUCCEEDED — set the payment PAID (processorPaymentRef @unique is the second
    // idempotency primitive: a replay with the same ref hits P2002 → no-op upstream).
    await tx.bookingPayment.update({
      where: { id: payment.id },
      data: {
        status: 'PAID',
        processorPaymentRef: event.payload.paymentRef,
        paymentMethodToken: event.payload.paymentMethodToken ?? null,
        paidAt: new Date(),
      },
    });
    await this.audit.record(
      BookingEvents.paymentCollected({
        organizationId: payment.organizationId,
        bookingPaymentId: payment.id,
        bookingId: payment.bookingId,
        kind: payment.kind,
        correlationId: cid,
      }),
      tx,
    );

    // A fee collection (NO_SHOW_FEE / LATE_CANCEL_FEE) does NOT mint a meeting or re-confirm —
    // only a BOOKING_FEE collection confirms the booking + mints the meeting.
    if (payment.kind !== 'BOOKING_FEE') {
      return;
    }

    // Already confirmed (e.g. a duplicate booking-fee path) ⇒ nothing more to do.
    if (payment.booking.status === 'CONFIRMED') {
      return;
    }

    const { meetingId } = await this.minter.mintForBooking(tx, {
      organizationId: payment.organizationId,
      practitionerAccountId: payment.booking.page.practitionerAccountId,
      title: payment.booking.page.title,
      timezone: 'Asia/Kolkata',
      durationMinutes: payment.booking.page.durationMinutes,
      startsAt: await this.slotStart(tx, payment.booking.slotId),
    });
    await tx.booking.update({
      where: { id: payment.bookingId },
      data: { status: 'CONFIRMED', meetingId, confirmedAt: new Date() },
    });
    await this.audit.record(
      BookingEvents.confirmed({
        organizationId: payment.organizationId,
        actor: { actorType: 'SYSTEM' },
        bookingId: payment.bookingId,
        meetingId,
        correlationId: cid,
      }),
      tx,
    );
  }

  private async slotStart(
    tx: Prisma.TransactionClient,
    slotId: string,
  ): Promise<Date> {
    const slot = await tx.availabilitySlot.findUnique({ where: { id: slotId } });
    if (slot === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Slot vanished during confirmation',
      );
    }
    return slot.startsAt;
  }
}
