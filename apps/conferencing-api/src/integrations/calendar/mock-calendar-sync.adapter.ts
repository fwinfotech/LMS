import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../../database/database.module.js';
import type { CalendarSyncPort } from '../../meetings/calendar-sync.port.js';

export { CALENDAR_SYNC_PORT } from '../../meetings/calendar-sync.port.js';

/**
 * T046 — the REAL adapter FILLING the 002 CalendarSyncPort seam (feature 019, US3),
 * mock/no-live. The port's `pushMeeting`/`removeMeeting` interface is UNCHANGED
 * (update = upsert via pushMeeting, cancel = removeMeeting). NO live Google/Microsoft
 * call is made — it upserts/removes a DB-backed CalendarSyncMapping against the org's
 * CONNECTED connection and mints a stable mock externalEventId. A live adapter
 * attaches later behind this unchanged port (recorded in plan Deferred dependencies).
 *
 * Uses the raw PRISMA client (the fan-out/reconcile path runs outside an @OrgScoped
 * request — the EntitlementService/sweeper precedent) with an explicit org filter.
 */
@Injectable()
export class MockCalendarSyncAdapter implements CalendarSyncPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Upsert the meeting↔external-entry mapping (create + update reconciliation). */
  async pushMeeting(organizationId: string, meetingId: string): Promise<void> {
    const connection = await this.prisma.calendarConnection.findFirst({
      where: { organizationId, status: 'CONNECTED' },
      orderBy: { createdAt: 'asc' },
    });
    if (connection === null) return; // no CONNECTED calendar → nothing to reconcile

    const existing = await this.prisma.calendarSyncMapping.findUnique({
      where: {
        connectionId_meetingId: { connectionId: connection.id, meetingId },
      },
    });
    if (existing === null) {
      await this.prisma.calendarSyncMapping.create({
        data: {
          organizationId,
          connectionId: connection.id,
          meetingId,
          // The mock external-calendar entry id (a live adapter uses the provider's id).
          externalEventId: `mockcal_${randomUUID().replace(/-/gu, '')}`,
          state: 'SYNCED',
          lastSyncedAt: new Date(),
        },
      });
      return;
    }
    // Update / conflict reconciliation: VideoMeet-authority — overwrite to match the
    // meeting (deterministic, never a merge); a REMOVED mapping is re-synced.
    await this.prisma.calendarSyncMapping.update({
      where: { id: existing.id },
      data: { state: 'SYNCED', lastSyncedAt: new Date() },
    });
  }

  /** Mark the mapping REMOVED (cancel reconciliation — no active external entry). */
  async removeMeeting(organizationId: string, meetingId: string): Promise<void> {
    const connection = await this.prisma.calendarConnection.findFirst({
      where: { organizationId, status: 'CONNECTED' },
      orderBy: { createdAt: 'asc' },
    });
    if (connection === null) return;
    const existing = await this.prisma.calendarSyncMapping.findUnique({
      where: {
        connectionId_meetingId: { connectionId: connection.id, meetingId },
      },
    });
    if (existing === null) return;
    await this.prisma.calendarSyncMapping.update({
      where: { id: existing.id },
      data: { state: 'REMOVED', lastSyncedAt: new Date() },
    });
  }
}
