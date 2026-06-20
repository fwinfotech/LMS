import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import type {
  AvailabilitySlot,
  BookablePage,
  Booking,
  WaitlistEntry,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  PAYMENT_PROCESSOR_PORT,
  type PaymentProcessorPort,
} from '../billing/payment-processor.port.js';
import { BookingEvents } from './booking-events.js';
import { resolveBookingFee } from './booking-fee.policy.js';
import type {
  BookablePageAdminDto,
  BookingAdminDto,
  BookingListResponseDto,
  ChargeFeeResponseDto,
  CreateBookablePageRequestDto,
  OpenSlotsRequestDto,
  OpenSlotsResponseDto,
  SlotAdminDto,
  WaitlistEntryAdminDto,
  WaitlistListResponseDto,
} from './dto/booking.dto.js';

/** Org-wide roles see the whole org; HOST/ASSISTANT are confined to own pages. */
const ROLES_ORG_WIDE = new Set(['OWNER', 'ADMIN', 'AUDITOR']);

/**
 * Feature 034 — the REQUEST-scoped admin control plane (US1/US4). Over the request-scoped
 * TenantPrismaService (auto tenant-scoped at the data-access layer, Article VII) + the
 * RequestActor, so a foreign :orgId or a row outside this org is NOT_FOUND by construction
 * (FR-003). Default-deny is enforced by the controller's @RequirePermission('booking:read'|
 * 'booking:manage'); this service additionally narrows by OWN-SCOPE: a HOST only ever sees /
 * mutates pages whose practitionerAccountId === actor.accountId (the meetings ownScopeFilter
 * precedent), while OWNER/ADMIN/AUDITOR are org-wide.
 *
 * It NEVER mints a meeting (confirmation is payment-driven or, when no payment is required,
 * happens at reserve on the @Public path) — so it does NOT inject the request-scoped
 * MeetingsService and never touches the request-scope trap. Fee collection (no-show /
 * late-cancel) flows through the LOCAL PAYMENT_PROCESSOR_PORT + the pure booking-fee.policy
 * (server-authoritative; minor-unit integer money) into a SEPARATE BookingPayment ledger row,
 * never the SaaS Invoice path (FR-007). Every transition is audited PII-free (FR-008).
 */
@Injectable({ scope: Scope.REQUEST })
export class BookingAdminService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PAYMENT_PROCESSOR_PORT)
    private readonly processor: PaymentProcessorPort,
    private readonly audit: AuditRecorder,
  ) {}

  // --- pages (US1) -----------------------------------------------------------

  /** Create a page (DRAFT) owned by the actor, then PUBLISH it (the US1 happy path). */
  async createPage(
    actor: RequestActor,
    dto: CreateBookablePageRequestDto,
  ): Promise<BookablePageAdminDto> {
    let page: BookablePage;
    try {
      page = await this.tenantPrisma.tenant.bookablePage.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          practitionerAccountId: actor.accountId,
          slug: dto.slug,
          title: dto.title,
          description: dto.description ?? null,
          status: 'PUBLISHED',
          durationMinutes: dto.durationMinutes,
          priceMinor: dto.priceMinor,
          requirePaymentAtBooking: dto.requirePaymentAtBooking,
          noShowFeeMinor: dto.noShowFeeMinor,
          lateCancelFeeMinor: dto.lateCancelFeeMinor,
          lateCancelWindowMinutes: dto.lateCancelWindowMinutes,
          publishedAt: new Date(),
          createdByAccountId: actor.accountId,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'BOOKING_INVALID_STATE',
          `A bookable page with slug '${dto.slug}' already exists`,
        );
      }
      throw error;
    }
    await this.audit.record(
      BookingEvents.pagePublished({
        organizationId: this.tenantPrisma.organizationId,
        actorAccountId: actor.accountId,
        pageId: page.id,
        correlationId: actor.correlationId,
      }),
    );
    return this.toPageDto(page);
  }

  async listPages(actor: RequestActor): Promise<BookablePageAdminDto[]> {
    const pages = await this.tenantPrisma.tenant.bookablePage.findMany({
      where: this.ownScope(actor),
      orderBy: { createdAt: 'desc' },
    });
    return pages.map((p) => this.toPageDto(p));
  }

  async publishPage(
    actor: RequestActor,
    pageId: string,
  ): Promise<BookablePageAdminDto> {
    const page = await this.requirePage(actor, pageId);
    if (page.status === 'PUBLISHED') {
      return this.toPageDto(page); // idempotent no-op (Article XII).
    }
    const updated = await this.tenantPrisma.tenant.bookablePage.update({
      where: { id: page.id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    await this.audit.record(
      BookingEvents.pagePublished({
        organizationId: this.tenantPrisma.organizationId,
        actorAccountId: actor.accountId,
        pageId: page.id,
        correlationId: actor.correlationId,
      }),
    );
    return this.toPageDto(updated);
  }

  async unpublishPage(
    actor: RequestActor,
    pageId: string,
  ): Promise<BookablePageAdminDto> {
    const page = await this.requirePage(actor, pageId);
    if (page.status === 'UNPUBLISHED') {
      return this.toPageDto(page); // idempotent no-op.
    }
    const updated = await this.tenantPrisma.tenant.bookablePage.update({
      where: { id: page.id },
      data: { status: 'UNPUBLISHED' },
    });
    await this.audit.record(
      BookingEvents.pageUnpublished({
        organizationId: this.tenantPrisma.organizationId,
        actorAccountId: actor.accountId,
        pageId: page.id,
        correlationId: actor.correlationId,
      }),
    );
    return this.toPageDto(updated);
  }

  // --- slots (US1) -----------------------------------------------------------

  /** Open OPEN availability slots on a page. Idempotent per (page, startsAt) — a duplicate
   * start time is skipped (@@unique([bookablePageId, startsAt]) → P2002 swallowed). */
  async openSlots(
    actor: RequestActor,
    pageId: string,
    dto: OpenSlotsRequestDto,
  ): Promise<OpenSlotsResponseDto> {
    const page = await this.requirePage(actor, pageId);
    const created: AvailabilitySlot[] = [];
    for (const iso of dto.startsAt) {
      try {
        const slot = await this.tenantPrisma.tenant.availabilitySlot.create({
          data: {
            organizationId: this.tenantPrisma.organizationId,
            bookablePageId: page.id,
            startsAt: new Date(iso),
            status: 'OPEN',
          },
        });
        created.push(slot);
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          continue; // a slot already exists at this start time — idempotent skip.
        }
        throw error;
      }
    }
    if (created.length > 0) {
      await this.audit.record(
        BookingEvents.slotsOpened({
          organizationId: this.tenantPrisma.organizationId,
          actorAccountId: actor.accountId,
          pageId: page.id,
          count: created.length,
          correlationId: actor.correlationId,
        }),
      );
    }
    return { slots: created.map((s) => this.toSlotDto(s)) };
  }

  /** Close an OPEN slot (CANCELLED). A BOOKED slot cannot be closed (BOOKING_INVALID_STATE). */
  async closeSlot(
    actor: RequestActor,
    pageId: string,
    slotId: string,
  ): Promise<SlotAdminDto> {
    const page = await this.requirePage(actor, pageId);
    const slot = await this.tenantPrisma.tenant.availabilitySlot.findFirst({
      where: { id: slotId, bookablePageId: page.id },
    });
    if (slot === null) throw this.slotNotFound();
    if (slot.status === 'CANCELLED') {
      return this.toSlotDto(slot); // idempotent no-op.
    }
    if (slot.status !== 'OPEN') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'BOOKING_INVALID_STATE',
        'Only an OPEN slot can be closed',
      );
    }
    const updated = await this.tenantPrisma.tenant.availabilitySlot.update({
      where: { id: slot.id },
      data: { status: 'CANCELLED' },
    });
    await this.audit.record(
      BookingEvents.slotsClosed({
        organizationId: this.tenantPrisma.organizationId,
        actorAccountId: actor.accountId,
        slotId: slot.id,
        correlationId: actor.correlationId,
      }),
    );
    return this.toSlotDto(updated);
  }

  // --- reads (US4, booking:read) ---------------------------------------------

  async listBookings(
    actor: RequestActor,
    pageId: string,
  ): Promise<BookingListResponseDto> {
    const page = await this.requirePage(actor, pageId);
    const rows = await this.tenantPrisma.tenant.booking.findMany({
      where: { bookablePageId: page.id },
      orderBy: { createdAt: 'desc' },
    });
    return { items: rows.map((b) => this.toBookingDto(b)) };
  }

  async listWaitlist(
    actor: RequestActor,
    pageId: string,
  ): Promise<WaitlistListResponseDto> {
    const page = await this.requirePage(actor, pageId);
    const slots = await this.tenantPrisma.tenant.availabilitySlot.findMany({
      where: { bookablePageId: page.id },
      select: { id: true },
    });
    const slotIds = slots.map((s) => s.id);
    if (slotIds.length === 0) return { items: [] };
    const rows = await this.tenantPrisma.tenant.waitlistEntry.findMany({
      where: { slotId: { in: slotIds }, status: 'ACTIVE' },
      orderBy: [{ slotId: 'asc' }, { position: 'asc' }],
    });
    return { items: rows.map((w) => this.toWaitlistDto(w)) };
  }

  // --- fee verdicts (US4, booking:manage) ------------------------------------

  /** Mark a CONFIRMED booking as NO_SHOW; charge the configured no-show fee (FR-006). */
  async markNoShow(
    actor: RequestActor,
    pageId: string,
    bookingId: string,
  ): Promise<ChargeFeeResponseDto> {
    const { page, booking } = await this.requireBooking(actor, pageId, bookingId);
    if (booking.status !== 'CONFIRMED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'BOOKING_INVALID_STATE',
        'Only a CONFIRMED booking can be marked no-show',
      );
    }
    const slot = await this.requireSlot(booking.slotId);
    const fee = resolveBookingFee({
      action: 'NO_SHOW',
      slotStartsAt: slot.startsAt,
      now: new Date(),
      noShowFeeMinor: page.noShowFeeMinor,
      lateCancelFeeMinor: page.lateCancelFeeMinor,
      lateCancelWindowMinutes: page.lateCancelWindowMinutes,
    });

    return this.prisma.$transaction(async (tx) => {
      await tx.booking.update({
        where: { id: booking.id },
        data: { status: 'NO_SHOW', noShowAt: new Date() },
      });
      let chargedPaymentId: string | null = null;
      if (fee.kind === 'NO_SHOW_FEE' && fee.amountMinor > 0) {
        chargedPaymentId = await this.chargeFee(tx, {
          booking,
          page,
          kind: 'NO_SHOW_FEE',
          amountMinor: fee.amountMinor,
        });
        await this.audit.record(
          BookingEvents.noShowCharged({
            organizationId: this.tenantPrisma.organizationId,
            actorAccountId: actor.accountId,
            bookingId: booking.id,
            bookingPaymentId: chargedPaymentId,
            amountMinor: fee.amountMinor,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      } else {
        await this.audit.record(
          BookingEvents.cancelled({
            organizationId: this.tenantPrisma.organizationId,
            actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
            bookingId: booking.id,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }
      return {
        bookingId: booking.id,
        status: 'NO_SHOW' as const,
        feeKind: fee.kind,
        feeAmountMinor: fee.amountMinor,
      };
    });
  }

  /** Cancel a CONFIRMED/PENDING_PAYMENT booking; charge the late-cancel fee when inside the
   * window (FR-006); release the slot + promote the FIFO waitlist head (US3). */
  async cancelBooking(
    actor: RequestActor,
    pageId: string,
    bookingId: string,
  ): Promise<ChargeFeeResponseDto> {
    const { page, booking } = await this.requireBooking(actor, pageId, bookingId);
    if (booking.status === 'CANCELLED' || booking.status === 'NO_SHOW') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'BOOKING_INVALID_STATE',
        'The booking is already closed',
      );
    }
    const slot = await this.requireSlot(booking.slotId);
    const fee = resolveBookingFee({
      action: 'CANCEL',
      slotStartsAt: slot.startsAt,
      now: new Date(),
      noShowFeeMinor: page.noShowFeeMinor,
      lateCancelFeeMinor: page.lateCancelFeeMinor,
      lateCancelWindowMinutes: page.lateCancelWindowMinutes,
    });

    return this.prisma.$transaction(async (tx) => {
      await tx.booking.update({
        where: { id: booking.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      // Release the slot (it becomes OPEN again for the promoted waitlister / new bookings).
      await tx.availabilitySlot.update({
        where: { id: slot.id },
        data: { status: 'OPEN' },
      });
      await this.audit.record(
        BookingEvents.cancelled({
          organizationId: this.tenantPrisma.organizationId,
          actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
          bookingId: booking.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );

      let chargedPaymentId: string | null = null;
      if (fee.kind === 'LATE_CANCEL_FEE' && fee.amountMinor > 0) {
        chargedPaymentId = await this.chargeFee(tx, {
          booking,
          page,
          kind: 'LATE_CANCEL_FEE',
          amountMinor: fee.amountMinor,
        });
        await this.audit.record(
          BookingEvents.lateCancelCharged({
            organizationId: this.tenantPrisma.organizationId,
            actorAccountId: actor.accountId,
            bookingId: booking.id,
            bookingPaymentId: chargedPaymentId,
            amountMinor: fee.amountMinor,
            correlationId: actor.correlationId,
          }),
          tx,
        );
      }

      // Promote the FIFO head of the waitlist for this slot (US3).
      await this.promoteWaitlistHead(tx, actor, slot.id);

      return {
        bookingId: booking.id,
        status: 'CANCELLED' as const,
        feeKind: fee.kind,
        feeAmountMinor: fee.amountMinor,
      };
    });
  }

  // --- helpers ---------------------------------------------------------------

  /** Create the SEPARATE collection-ledger BookingPayment for a fee + its processor order.
   * The order ref is the booking-pipeline mapping key, disjoint from the SaaS subscriptionRef
   * (FR-007). Returns the new payment id. NEVER touches card data. */
  private async chargeFee(
    tx: Prisma.TransactionClient,
    params: {
      booking: Booking;
      page: BookablePage;
      kind: 'NO_SHOW_FEE' | 'LATE_CANCEL_FEE';
      amountMinor: number;
    },
  ): Promise<string> {
    const order = await this.processor.createOrder({
      amountMinor: params.amountMinor,
      currency: params.page.currency,
    });
    const payment = await tx.bookingPayment.create({
      data: {
        organizationId: this.tenantPrisma.organizationId,
        bookingId: params.booking.id,
        kind: params.kind,
        processorOrderRef: order.orderId,
        amountMinor: params.amountMinor,
        currency: params.page.currency,
        status: 'CREATED',
      },
    });
    return payment.id;
  }

  /** Promote the lowest-position ACTIVE waitlist entry for a slot to PROMOTED + audit. */
  private async promoteWaitlistHead(
    tx: Prisma.TransactionClient,
    actor: RequestActor,
    slotId: string,
  ): Promise<void> {
    const head = await tx.waitlistEntry.findFirst({
      where: {
        slotId,
        status: 'ACTIVE',
        organizationId: this.tenantPrisma.organizationId,
      },
      orderBy: { position: 'asc' },
    });
    if (head === null) return;
    await tx.waitlistEntry.update({
      where: { id: head.id },
      data: { status: 'PROMOTED', promotedAt: new Date() },
    });
    await this.audit.record(
      BookingEvents.promoted({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        waitlistEntryId: head.id,
        slotId,
        correlationId: actor.correlationId,
      }),
      tx,
    );
  }

  /** OWN-SCOPE filter: HOST/ASSISTANT confined to own pages; org-wide roles see all. */
  private ownScope(actor: RequestActor): Prisma.BookablePageWhereInput {
    const role = actor.membership?.role;
    if (role !== undefined && ROLES_ORG_WIDE.has(role)) return {};
    // HOST (and any non-org-wide grant holder) sees only its own pages.
    return { practitionerAccountId: actor.accountId };
  }

  /** Resolve a page in this org under own-scope, else NOT_FOUND (indistinguishable). */
  private async requirePage(
    actor: RequestActor,
    pageId: string,
  ): Promise<BookablePage> {
    const page = await this.tenantPrisma.tenant.bookablePage.findFirst({
      where: { id: pageId, ...this.ownScope(actor) },
    });
    if (page === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'BOOKING_PAGE_NOT_FOUND',
        'Bookable page not found',
      );
    }
    return page;
  }

  private async requireBooking(
    actor: RequestActor,
    pageId: string,
    bookingId: string,
  ): Promise<{ page: BookablePage; booking: Booking }> {
    const page = await this.requirePage(actor, pageId);
    const booking = await this.tenantPrisma.tenant.booking.findFirst({
      where: { id: bookingId, bookablePageId: page.id },
    });
    if (booking === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Booking not found',
      );
    }
    return { page, booking };
  }

  private async requireSlot(slotId: string): Promise<AvailabilitySlot> {
    const slot = await this.tenantPrisma.tenant.availabilitySlot.findFirst({
      where: { id: slotId },
    });
    if (slot === null) throw this.slotNotFound();
    return slot;
  }

  private slotNotFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'BOOKING_NOT_FOUND',
      'Slot not found',
    );
  }

  private toPageDto(page: BookablePage): BookablePageAdminDto {
    return {
      id: page.id,
      slug: page.slug,
      title: page.title,
      status: page.status,
      practitionerAccountId: page.practitionerAccountId,
      durationMinutes: page.durationMinutes,
      priceMinor: page.priceMinor,
      requirePaymentAtBooking: page.requirePaymentAtBooking,
    };
  }

  private toSlotDto(slot: AvailabilitySlot): SlotAdminDto {
    return {
      id: slot.id,
      startsAt: slot.startsAt.toISOString(),
      status: slot.status,
    };
  }

  private toBookingDto(b: Booking): BookingAdminDto {
    return {
      id: b.id,
      slotId: b.slotId,
      clientName: b.clientName,
      status: b.status,
      meetingId: b.meetingId,
      priceMinor: b.priceMinor,
    };
  }

  private toWaitlistDto(w: WaitlistEntry): WaitlistEntryAdminDto {
    return {
      id: w.id,
      slotId: w.slotId,
      position: w.position,
      clientName: w.clientName,
      status: w.status,
    };
  }
}
