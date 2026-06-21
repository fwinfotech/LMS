import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';

/** The distinct affected-principal cohort derived from the affected meetings/recordings. */
export interface BreachCohort {
  readonly accountIds: string[];
  readonly guestIds: string[];
  readonly accountCount: number;
  readonly guestCount: number;
}

/**
 * Feature 022 — derives the affected-principal cohort for a breach incident (DPDP s.8(6)
 * blast radius). A SINGLETON (it is consumed by the breach service + dispatcher, both
 * singletons) that uses the RAW Prisma client and scopes EVERY query by organizationId
 * itself — it never trusts a caller-supplied list to cross the tenant boundary.
 *
 * Source of the cohort (FR-002):
 *   - the affected recordings resolve to their meetings (Recording.meetingId), folded into
 *     the affected-meeting set;
 *   - every AttendanceRecord for those meetings (scoped to the org) yields its accountId or
 *     guestIdentityId;
 *   - GuestIdentity rows scoped to those meetings (meetingRef) cover identified guests that
 *     may have no attendance record yet.
 *
 * Erased principals are excluded (FR-009): a GuestIdentity with erasedAt set is NEVER
 * re-contacted. Accounts are not soft-erased here (account erasure removes the row), so an
 * account id present in attendance is a live principal. The returned ids are DISTINCT.
 */
@Injectable()
export class BreachCohortService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async derive(input: {
    organizationId: string;
    affectedMeetingIds: readonly string[];
    affectedRecordingIds: readonly string[];
  }): Promise<BreachCohort> {
    const meetingIds = new Set<string>(input.affectedMeetingIds);

    // Resolve affected recordings → their meetings (org-scoped), folded into the set.
    if (input.affectedRecordingIds.length > 0) {
      const recordings = await this.prisma.recording.findMany({
        where: {
          organizationId: input.organizationId,
          id: { in: [...input.affectedRecordingIds] },
        },
        select: { meetingId: true },
      });
      for (const recording of recordings) {
        meetingIds.add(recording.meetingId);
      }
    }

    const accountIds = new Set<string>();
    const guestIds = new Set<string>();

    if (meetingIds.size === 0) {
      return { accountIds: [], guestIds: [], accountCount: 0, guestCount: 0 };
    }

    const meetingIdList = [...meetingIds];

    // Members + guests with an attendance record for an affected meeting (org-scoped).
    const records = await this.prisma.attendanceRecord.findMany({
      where: {
        organizationId: input.organizationId,
        meetingId: { in: meetingIdList },
      },
      select: { accountId: true, guestIdentityId: true },
    });
    for (const record of records) {
      if (record.accountId !== null) {
        accountIds.add(record.accountId);
      } else if (record.guestIdentityId !== null) {
        guestIds.add(record.guestIdentityId);
      }
    }

    // Identified guests scoped to an affected meeting — excludes erased principals
    // (FR-009: an erased guest is never re-contacted).
    const guests = await this.prisma.guestIdentity.findMany({
      where: {
        organizationId: input.organizationId,
        meetingRef: { in: meetingIdList },
        erasedAt: null,
      },
      select: { id: true },
    });
    for (const guest of guests) {
      guestIds.add(guest.id);
    }

    // An attendance record may reference a guest that has since been erased — drop those.
    if (guestIds.size > 0) {
      const liveGuests = await this.prisma.guestIdentity.findMany({
        where: {
          organizationId: input.organizationId,
          id: { in: [...guestIds] },
          erasedAt: null,
        },
        select: { id: true },
      });
      const live = new Set(liveGuests.map((g) => g.id));
      for (const id of [...guestIds]) {
        if (!live.has(id)) guestIds.delete(id);
      }
    }

    const accountList = [...accountIds];
    const guestList = [...guestIds];
    return {
      accountIds: accountList,
      guestIds: guestList,
      accountCount: accountList.length,
      guestCount: guestList.length,
    };
  }
}
