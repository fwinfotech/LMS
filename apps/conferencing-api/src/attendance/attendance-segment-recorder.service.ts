import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';

/**
 * T017 — owns AttendanceSegment writes (the append-only segment-sum ledger; FR-002/
 * FR-003). Reads/writes ONLY the raw global PrismaClient (PRISMA) so MediaModule can
 * bind this via the PRESENCE_SEGMENT_PORT adapter without any hard dependency on
 * attendance logic.
 *
 * `openSegment` inserts a NEW open row for an identity — UNLESS one is already open
 * (idempotent: a transient RECONNECTING→CONNECTED flip with a still-open segment must
 * not double-open). A reconnect AFTER a sweeper DROPPED close finds no open row, so it
 * opens a fresh interval (the segment-sum keeps both intervals, the offline gap excluded).
 * `closeSegment` sets endedAt/closeReason on the single OPEN row via a guarded updateMany
 * (where endedAt: null). Strictly append-only (the DB trigger forbids re-closing a closed
 * row and any delete).
 */
@Injectable()
export class AttendanceSegmentRecorder {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async openSegment(input: {
    mediaSessionId: string;
    meetingId: string;
    organizationId: string;
    resolvedIdentityKey: string;
    accountId?: string | null;
    guestIdentityId?: string | null;
    participantId?: string | null;
    startedAt: Date;
  }): Promise<void> {
    const open = await this.prisma.attendanceSegment.findFirst({
      where: {
        mediaSessionId: input.mediaSessionId,
        resolvedIdentityKey: input.resolvedIdentityKey,
        endedAt: null,
      },
      select: { id: true },
    });
    if (open !== null) return; // already inside an open interval — no double-open.

    await this.prisma.attendanceSegment.create({
      data: {
        organizationId: input.organizationId,
        mediaSessionId: input.mediaSessionId,
        meetingId: input.meetingId,
        resolvedIdentityKey: input.resolvedIdentityKey,
        accountId: input.accountId ?? null,
        guestIdentityId: input.guestIdentityId ?? null,
        participantId: input.participantId ?? null,
        source: 'MAIN',
        startedAt: input.startedAt,
      },
    });
  }

  async closeSegment(input: {
    mediaSessionId: string;
    resolvedIdentityKey: string;
    endedAt: Date;
    closeReason: 'LEAVE' | 'DROPPED';
  }): Promise<void> {
    // Close the single OPEN row (guarded by endedAt: null — the append-only transition).
    const open = await this.prisma.attendanceSegment.findFirst({
      where: {
        mediaSessionId: input.mediaSessionId,
        resolvedIdentityKey: input.resolvedIdentityKey,
        endedAt: null,
      },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });
    if (open === null) return; // no open interval — idempotent no-op.

    await this.prisma.attendanceSegment.updateMany({
      where: { id: open.id, endedAt: null },
      data: { endedAt: input.endedAt, closeReason: input.closeReason },
    });
  }
}
