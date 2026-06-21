import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import type { DeliveryRecipient } from './notification-delivery.service.js';

/**
 * Resolves the concrete recipients for a meeting/occurrence + a recipient scope
 * (R6). The intent (002's ReminderDueIntent etc.) carries a scope, NOT a recipient
 * list — the "who" decision lives where the "deliver" decision lives.
 *
 * - HOST → the meeting's host Account (email + display name).
 * - PARTICIPANTS → the meeting's known participants: org members who attended/were
 *   invited via attendance records + identified guests. Guests have no stored email
 *   (they are claimed-name only), so a guest recipient carries a synthesized,
 *   non-routable address keyed by its stable guest id — in NO-LIVE-SEND the row is
 *   still recorded for the exactly-once ledger; a live transport would skip an empty
 *   address. The address is PII-minimized into recipientRef regardless.
 * - ALL → HOST ∪ PARTICIPANTS.
 */
@Injectable()
export class NotificationRecipientsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async resolveForMeeting(args: {
    organizationId: string;
    meetingId: string;
    occurrenceId?: string | undefined;
    scope: 'ALL' | 'HOST' | 'PARTICIPANTS';
  }): Promise<DeliveryRecipient[]> {
    const recipients: DeliveryRecipient[] = [];
    const seen = new Set<string>();

    if (args.scope === 'HOST' || args.scope === 'ALL') {
      const host = await this.resolveHost(args.organizationId, args.meetingId);
      if (host !== null && !seen.has(host.email)) {
        seen.add(host.email);
        recipients.push(host);
      }
    }

    if (args.scope === 'PARTICIPANTS' || args.scope === 'ALL') {
      for (const participant of await this.resolveParticipants(
        args.organizationId,
        args.meetingId,
      )) {
        if (seen.has(participant.email)) continue;
        seen.add(participant.email);
        recipients.push(participant);
      }
    }

    return recipients;
  }

  /** The meeting host as a recipient (the host Account). */
  async resolveHost(
    organizationId: string,
    meetingId: string,
  ): Promise<DeliveryRecipient | null> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId },
      select: { hostAccountId: true },
    });
    if (meeting === null) return null;
    return this.accountRecipient(meeting.hostAccountId);
  }

  /** A single account as a recipient (used by billing/certificate paths). */
  async accountRecipient(
    accountId: string,
  ): Promise<DeliveryRecipient | null> {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { email: true, displayName: true },
    });
    if (account === null) return null;
    return {
      email: account.email,
      displayName: account.displayName,
      accountId,
    };
  }

  /** A guest identity as a recipient (no stored email → synthesized non-routable ref). */
  async guestRecipient(
    guestIdentityId: string,
  ): Promise<DeliveryRecipient | null> {
    const guest = await this.prisma.guestIdentity.findUnique({
      where: { id: guestIdentityId },
      select: { displayName: true },
    });
    if (guest === null) return null;
    return {
      email: `guest+${guestIdentityId}@notifications.local`,
      displayName: guest.displayName,
      guestId: guestIdentityId,
    };
  }

  /** The meeting's known participants (members via attendance + identified guests). */
  async resolveParticipants(
    organizationId: string,
    meetingId: string,
  ): Promise<DeliveryRecipient[]> {
    const out: DeliveryRecipient[] = [];

    // Members + guests who have an attendance record for this meeting.
    const records = await this.prisma.attendanceRecord.findMany({
      where: { organizationId, meetingId },
      select: { accountId: true, guestIdentityId: true, displayName: true },
    });
    for (const record of records) {
      if (record.accountId !== null) {
        const recipient = await this.accountRecipient(record.accountId);
        if (recipient !== null) out.push(recipient);
      } else if (record.guestIdentityId !== null) {
        out.push({
          email: `guest+${record.guestIdentityId}@notifications.local`,
          displayName: record.displayName,
          guestId: record.guestIdentityId,
        });
      }
    }

    // Identified guests scoped to this meeting (covers pre-session reminders before
    // an attendance record exists) — meetingRef is the denormalized scope.
    const guests = await this.prisma.guestIdentity.findMany({
      where: { organizationId, meetingRef: meetingId, erasedAt: null },
      select: { id: true, displayName: true },
    });
    for (const guest of guests) {
      out.push({
        email: `guest+${guest.id}@notifications.local`,
        displayName: guest.displayName,
        guestId: guest.id,
      });
    }

    return out;
  }
}
