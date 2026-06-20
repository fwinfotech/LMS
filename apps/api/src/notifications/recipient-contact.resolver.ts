import { Inject, Injectable } from '@nestjs/common';
import type { NotificationChannel, PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import { contactRefOf, resolvedIdentityKey } from './recipient-contact.identity.js';

/**
 * Feature 025 — resolves the opted-in mobile contact for a subject on a messaging channel.
 * A SINGLETON injecting the ROOT @Inject(PRISMA) (NOT TenantPrismaService) because it runs
 * inside the singleton, sweeper-driven NotificationDeliveryService graph; it scopes by
 * organizationId explicitly.
 *
 * Returns `{ phoneE164, contactRef }` ONLY when the contact exists, is not erased, has the
 * channel's number, AND carries the channel's opt-in flag = true. Otherwise null — the caller
 * records the leg SUPPRESSED with a reason (NO-SILENT-DROP). The raw phone is route-only; the
 * contactRef is the PII-minimized handle for the log/audit boundaries (FR-004).
 */
export interface ResolvedContact {
  /** Route-only — handed to MESSAGING_PORT; NEVER persisted/logged in clear. */
  readonly phoneE164: string;
  /** The PII-minimized handle (sha256-truncated) for the NotificationLog recipientRef. */
  readonly contactRef: string;
}

@Injectable()
export class RecipientContactResolver {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** The opted-in contact for (org, subject, channel) or null (caller suppresses-with-reason). */
  async resolve(input: {
    readonly organizationId: string;
    readonly channel: NotificationChannel;
    readonly accountId?: string | null | undefined;
    readonly guestIdentityId?: string | null | undefined;
  }): Promise<ResolvedContact | null> {
    if (input.channel !== 'SMS' && input.channel !== 'WHATSAPP') return null;
    if (
      (input.accountId ?? null) === null &&
      (input.guestIdentityId ?? null) === null
    ) {
      return null;
    }

    const identityKey = resolvedIdentityKey({
      accountId: input.accountId ?? null,
      guestIdentityId: input.guestIdentityId ?? null,
    });
    const contact = await this.prisma.recipientContact.findUnique({
      where: {
        organizationId_resolvedIdentityKey: {
          organizationId: input.organizationId,
          resolvedIdentityKey: identityKey,
        },
      },
      select: {
        phoneE164: true,
        whatsappE164: true,
        optInSms: true,
        optInWhatsapp: true,
        erasedAt: true,
      },
    });
    if (contact === null || contact.erasedAt !== null) return null;

    const number =
      input.channel === 'SMS' ? contact.phoneE164 : contact.whatsappE164;
    const optedIn =
      input.channel === 'SMS' ? contact.optInSms : contact.optInWhatsapp;
    if (!optedIn || number === null || number === '') return null;

    return { phoneE164: number, contactRef: contactRefOf(number) };
  }
}
