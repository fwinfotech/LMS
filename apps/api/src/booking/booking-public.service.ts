import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import { correlationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  PAYMENT_PROCESSOR_PORT,
  type PaymentProcessorPort,
} from '../billing/payment-processor.port.js';
import { BookingEvents } from './booking-events.js';
import { BookingMeetingMinter } from './booking-meeting-minter.js';
import type {
  PublicBookablePageDto,
  ReserveBookingRequestDto,
  ReserveBookingResponseDto,
  WaitlistRequestDto,
  WaitlistResponseDto,
} from './dto/booking.dto.js';

/**
 * Feature 034 — the @Public booking surface (US2/US3). NON-request-scoped: raw @Inject(PRISMA),
 * NEVER TenantPrismaService (FR-005). The org is ALWAYS resolved FROM the path slug → the owning
 * BookablePage.organizationId, NEVER from a client-supplied org id (FR-003) — so a forged slug
 * resolves to nothing and leaks nothing (BOOKING_PAGE_NOT_FOUND).
 *
 * Exactly-once reservation (FR-001): the Booking.slotId @unique is the no-double-book primitive.
 * Two concurrent reserve()s race to INSERT the same slotId; exactly one wins and the loser's
 * INSERT raises P2002 → 409 SLOT_TAKEN. Idempotent reserve (same idempotencyKey) is the
 * @@unique([bookablePageId, idempotencyKey]) — a replay returns the existing booking.
 */
@Injectable()
export class BookingPublicService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PAYMENT_PROCESSOR_PORT)
    private readonly processor: PaymentProcessorPort,
    private readonly minter: BookingMeetingMinter,
    private readonly audit: AuditRecorder,
  ) {}

  /** Resolve a PUBLISHED page by slug + its OPEN slots. Org never from the client. */
  async getPublicPage(slug: string): Promise<PublicBookablePageDto> {
    const page = await this.prisma.bookablePage.findFirst({
      where: { slug, status: 'PUBLISHED' },
    });
    if (page === null) {
      // Indistinguishable from a forged / unpublished slug (no leak).
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'BOOKING_PAGE_NOT_FOUND',
        'No bookable page is published at this address',
      );
    }
    const openSlots = await this.prisma.availabilitySlot.findMany({
      where: { bookablePageId: page.id, status: 'OPEN' },
      orderBy: { startsAt: 'asc' },
    });
    return {
      slug: page.slug,
      title: page.title,
      description: page.description,
      durationMinutes: page.durationMinutes,
      priceMinor: page.priceMinor,
      currency: page.currency,
      requirePaymentAtBooking: page.requirePaymentAtBooking,
      openSlots: openSlots.map((s) => ({
        id: s.id,
        startsAt: s.startsAt.toISOString(),
      })),
    };
  }

  /**
   * Reserve an OPEN slot. EXACTLY-ONCE under concurrency (Booking.slotId @unique). When the
   * page requires payment ⇒ PENDING_PAYMENT + a created BookingPayment + a processor order
   * (returned). Otherwise CONFIRMED immediately + a minted meeting, all in-tx.
   */
  async reserve(
    slug: string,
    dto: ReserveBookingRequestDto,
  ): Promise<ReserveBookingResponseDto> {
    const cid = correlationId();
    const page = await this.prisma.bookablePage.findFirst({
      where: { slug, status: 'PUBLISHED' },
    });
    if (page === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'BOOKING_PAGE_NOT_FOUND',
        'No bookable page is published at this address',
      );
    }

    // Idempotent reserve: a replay of the same (page, idempotencyKey) returns the booking.
    const existing = await this.prisma.booking.findUnique({
      where: {
        bookablePageId_idempotencyKey: {
          bookablePageId: page.id,
          idempotencyKey: dto.idempotencyKey,
        },
      },
      include: { payments: true },
    });
    if (existing !== null) {
      const order =
        existing.payments[0] !== undefined &&
        existing.status === 'PENDING_PAYMENT'
          ? {
              orderId: existing.payments[0].processorOrderRef,
              amountMinor: existing.payments[0].amountMinor,
              currency: existing.payments[0].currency,
            }
          : null;
      return {
        bookingId: existing.id,
        status:
          existing.status === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING_PAYMENT',
        order,
      };
    }

    // The slot must exist on this page and be OPEN (resolved server-side, never trusted).
    const slot = await this.prisma.availabilitySlot.findFirst({
      where: { id: dto.slotId, bookablePageId: page.id },
    });
    if (slot === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'No such slot on this page',
      );
    }
    if (slot.status !== 'OPEN') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'SLOT_TAKEN',
        'This slot is no longer available',
      );
    }

    const requiresPayment =
      page.requirePaymentAtBooking && page.priceMinor > 0;

    // Pre-create the processor order OUTSIDE the tx (it is a pure mock call; the order ref is
    // the booking-pipeline mapping key, disjoint from the SaaS subscriptionRef).
    const order = requiresPayment
      ? await this.processor.createOrder({
          amountMinor: page.priceMinor,
          currency: page.currency,
        })
      : null;

    try {
      return await this.prisma.$transaction(async (tx) => {
        // The exactly-once INSERT — slotId @unique. A concurrent winner ⇒ P2002 below.
        const booking = await tx.booking.create({
          data: {
            organizationId: page.organizationId,
            bookablePageId: page.id,
            slotId: slot.id,
            clientName: dto.clientName,
            clientContactRef: dto.clientContactRef ?? null,
            status: requiresPayment ? 'PENDING_PAYMENT' : 'CONFIRMED',
            priceMinor: page.priceMinor,
            currency: page.currency,
            idempotencyKey: dto.idempotencyKey,
          },
        });

        // Claim the slot. (The @unique slotId already guarantees a single booking; this keeps
        // the slot row's status coherent for the public listing + admin view.)
        await tx.availabilitySlot.update({
          where: { id: slot.id },
          data: { status: 'BOOKED' },
        });

        await this.audit.record(
          BookingEvents.reserved({
            organizationId: page.organizationId,
            bookingId: booking.id,
            slotId: slot.id,
            requiresPayment,
            correlationId: cid,
          }),
          tx,
        );

        if (requiresPayment && order !== null) {
          await tx.bookingPayment.create({
            data: {
              organizationId: page.organizationId,
              bookingId: booking.id,
              kind: 'BOOKING_FEE',
              processorOrderRef: order.orderId,
              amountMinor: page.priceMinor,
              currency: page.currency,
              status: 'CREATED',
            },
          });
          return {
            bookingId: booking.id,
            status: 'PENDING_PAYMENT' as const,
            order: {
              orderId: order.orderId,
              amountMinor: order.amountMinor,
              currency: order.currency,
            },
          };
        }

        // No payment required ⇒ confirm + mint the meeting now (in-tx, raw PRISMA).
        const { meetingId } = await this.minter.mintForBooking(tx, {
          organizationId: page.organizationId,
          practitionerAccountId: page.practitionerAccountId,
          title: page.title,
          timezone: 'Asia/Kolkata',
          durationMinutes: page.durationMinutes,
          startsAt: slot.startsAt,
        });
        await tx.booking.update({
          where: { id: booking.id },
          data: { status: 'CONFIRMED', meetingId, confirmedAt: new Date() },
        });
        await this.audit.record(
          BookingEvents.confirmed({
            organizationId: page.organizationId,
            actor: { actorType: 'SYSTEM' },
            bookingId: booking.id,
            meetingId,
            correlationId: cid,
          }),
          tx,
        );
        return { bookingId: booking.id, status: 'CONFIRMED' as const, order: null };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // A concurrent reserve already took this slot (slotId @unique) OR raced the same
        // idempotencyKey. Either way the caller lost the race — surface 409 SLOT_TAKEN.
        throw new AppException(
          HttpStatus.CONFLICT,
          'SLOT_TAKEN',
          'This slot was just taken',
        );
      }
      throw error;
    }
  }

  /** Join the FIFO waitlist for a taken slot. Position = next ordinal (@@unique([slot, pos])). */
  async waitlist(
    slug: string,
    dto: WaitlistRequestDto,
  ): Promise<WaitlistResponseDto> {
    const cid = correlationId();
    const page = await this.prisma.bookablePage.findFirst({
      where: { slug, status: 'PUBLISHED' },
    });
    if (page === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'BOOKING_PAGE_NOT_FOUND',
        'No bookable page is published at this address',
      );
    }
    const slot = await this.prisma.availabilitySlot.findFirst({
      where: { id: dto.slotId, bookablePageId: page.id },
    });
    if (slot === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'No such slot on this page',
      );
    }

    // Retry the FIFO append on a position race (@@unique([slotId, position]) → P2002).
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const last = await this.prisma.waitlistEntry.findFirst({
        where: { slotId: slot.id },
        orderBy: { position: 'desc' },
      });
      const position = (last?.position ?? 0) + 1;
      try {
        const entry = await this.prisma.$transaction(async (tx) => {
          const created = await tx.waitlistEntry.create({
            data: {
              organizationId: page.organizationId,
              slotId: slot.id,
              position,
              clientName: dto.clientName,
              clientContactRef: dto.clientContactRef ?? null,
              status: 'ACTIVE',
            },
          });
          await this.audit.record(
            BookingEvents.waitlisted({
              organizationId: page.organizationId,
              waitlistEntryId: created.id,
              slotId: slot.id,
              position,
              correlationId: cid,
            }),
            tx,
          );
          return created;
        });
        return { waitlistEntryId: entry.id, position: entry.position };
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          continue; // a concurrent enqueue took this position — recompute + retry
        }
        throw error;
      }
    }
    throw new AppException(
      HttpStatus.CONFLICT,
      'SLOT_TAKEN',
      'The waitlist is busy; please retry',
    );
  }
}
