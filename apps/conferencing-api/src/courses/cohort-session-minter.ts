import { Injectable } from '@nestjs/common';
import type { Prisma } from '@repo/conferencing-db';

import { JoinLinksService } from '../meetings/join-links.service.js';

/**
 * Feature 037 (T015) — server-authoritative meeting minting for a cohort session, OUTSIDE any
 * request scope. A verbatim adaptation of booking-meeting-minter.ts / materialization.sweeper.ts:
 * it creates the 002 Meeting + a single MeetingOccurrence + the HOST/PARTICIPANT join links
 * DIRECTLY via raw PRISMA inside the caller's transaction, reusing the EXPORTED (singleton)
 * JoinLinksService (FR-010).
 *
 * This is the ONLY safe way to mint from a SINGLETON helper — the request-scoped MeetingsService
 * (which takes a RequestActor) MUST NOT be injected here (the request-scope trap). The
 * request-scoped CoursesAdminService never injects MeetingsService; it calls this minter inside
 * its transaction. The cohort's instructor is the host; the session's start time is the
 * occurrence start.
 */
@Injectable()
export class CohortSessionMinter {
  constructor(private readonly joinLinks: JoinLinksService) {}

  /**
   * Mint a meeting + occurrence + HOST/PARTICIPANT join links for a cohort session, in `tx`.
   * Returns the new meeting id (stored on CohortSession.meetingId).
   */
  async mintForCohortSession(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      instructorAccountId: string;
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
        hostAccountId: params.instructorAccountId,
        createdByAccountId: params.instructorAccountId,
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
        createdByAccountId: params.instructorAccountId,
      });
    }

    return { meetingId: meeting.id };
  }
}
