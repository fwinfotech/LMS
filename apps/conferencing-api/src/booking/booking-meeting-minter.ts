import { Injectable } from '@nestjs/common';
import type { Prisma } from '@repo/conferencing-db';

import { JoinLinksService } from '../meetings/join-links.service.js';

/**
 * Feature 034 — server-authoritative meeting minting for a CONFIRMED booking, OUTSIDE any
 * request scope. Mirrors materialization.sweeper.ts: it creates the 002 Meeting + a single
 * MeetingOccurrence + the HOST/PARTICIPANT join links DIRECTLY via raw PRISMA inside the
 * caller's transaction, reusing the EXPORTED (singleton) JoinLinksService.
 *
 * This is the ONLY safe way to mint from the SINGLETON webhook/public paths — the
 * request-scoped MeetingsService (which takes a RequestActor) MUST NOT be injected here
 * (the request-scope trap). The admin control plane does not confirm bookings (confirmation
 * is payment-driven or, when no payment is required, happens at reserve), so all minting
 * flows through this helper.
 */
@Injectable()
export class BookingMeetingMinter {
  constructor(private readonly joinLinks: JoinLinksService) {}

  /**
   * Mint a meeting + occurrence + join links for a booking, in `tx`. Returns the new
   * meeting id (stored on Booking.meetingId). The practitioner is the host; the booking's
   * slot time is the occurrence start.
   */
  async mintForBooking(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      practitionerAccountId: string;
      title: string;
      timezone: string;
      durationMinutes: number;
      startsAt: Date;
    },
  ): Promise<{ meetingId: string }> {
    const meeting = await tx.meeting.create({
      data: {
        organizationId: params.organizationId,
        type: 'SCHEDULED',
        status: 'SCHEDULED',
        title: params.title,
        timezone: params.timezone,
        durationMinutes: params.durationMinutes,
        hostAccountId: params.practitionerAccountId,
        createdByAccountId: params.practitionerAccountId,
      },
    });

    const occurrence = await tx.meetingOccurrence.create({
      data: {
        organizationId: params.organizationId,
        meetingId: meeting.id,
        startsAt: params.startsAt,
        durationMinutes: params.durationMinutes,
        timezone: params.timezone,
        sequence: 0,
        originalStartsAt: params.startsAt,
        status: 'SCHEDULED',
      },
    });

    for (const role of ['HOST', 'PARTICIPANT'] as const) {
      await this.joinLinks.issue(tx, {
        organizationId: params.organizationId,
        meeting,
        occurrence,
        role,
        createdByAccountId: params.practitionerAccountId,
      });
    }

    return { meetingId: meeting.id };
  }
}
