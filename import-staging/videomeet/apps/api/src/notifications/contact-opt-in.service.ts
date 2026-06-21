import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, RecipientContact } from '@repo/database';
import { correlationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  RecipientContactDto,
  RecipientContactListDto,
  UpsertRecipientContactDto,
} from './dto/recipient-contact.dto.js';
import { NotificationEvents } from './notification-events.js';
import {
  contactRefOf,
  maskE164,
  normalizeE164,
  resolvedIdentityKey,
} from './recipient-contact.identity.js';

/**
 * Feature 025 — the admin opt-in plane (REQUEST-scoped via TenantPrismaService + the
 * authenticated actor). Upserts the per-subject RecipientContact idempotently on the
 * @@unique([organizationId, resolvedIdentityKey]); normalizes the E.164 deterministically;
 * audits `notification.contact_opted_in` / `notification.contact_opted_out` IN THE SAME
 * transaction as the write (no unaudited trust-relevant state change, FR-006). The raw phone
 * is NEVER returned (masked) and NEVER audited in clear (only the PII-minimized contactRef).
 *
 * The tenant write goes through `this.tenantPrisma.tenant` (org-scoped, default-deny); the
 * in-tx audit write uses the ROOT prisma transaction client (the audit table is not tenant-
 * owned). Idempotency: an existing contact for the subject is updated in place (one row).
 */
@Injectable()
export class ContactOptInService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  async list(): Promise<RecipientContactListDto> {
    const rows = await this.tenantPrisma.tenant.recipientContact.findMany({
      orderBy: { updatedAt: 'desc' },
    });
    return { items: rows.map(toDto) };
  }

  /** Capture/update a subject's mobile contact + per-channel opt-in (idempotent, audited). */
  async upsert(
    dto: UpsertRecipientContactDto,
    actorAccountId: string,
  ): Promise<RecipientContactDto> {
    const orgId = this.tenantPrisma.organizationId;
    const identityKey = this.identityKeyOrThrow(dto);
    const phone = this.normalizeOrThrow('phoneE164', dto.phoneE164);
    const whatsapp = this.normalizeOrThrow('whatsappE164', dto.whatsappE164);

    // An opt-in is only meaningful with the channel's number (no consent without a destination).
    if (dto.optInSms && phone === null) {
      throw this.invalid('optInSms requires a phoneE164');
    }
    if (dto.optInWhatsapp && whatsapp === null) {
      throw this.invalid('optInWhatsapp requires a whatsappE164');
    }

    const cid = correlationId();
    const optedInChannels: string[] = [];
    if (dto.optInSms) optedInChannels.push('SMS');
    if (dto.optInWhatsapp) optedInChannels.push('WHATSAPP');
    // The audit contactRef hashes whichever number drives an opt-in (else the first present one).
    const refNumber = phone ?? whatsapp;

    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await tx.recipientContact.upsert({
        where: {
          organizationId_resolvedIdentityKey: {
            organizationId: orgId,
            resolvedIdentityKey: identityKey,
          },
        },
        create: {
          organizationId: orgId,
          accountId: dto.accountId ?? null,
          guestIdentityId: dto.guestIdentityId ?? null,
          resolvedIdentityKey: identityKey,
          phoneE164: phone,
          whatsappE164: whatsapp,
          optInSms: dto.optInSms,
          optInWhatsapp: dto.optInWhatsapp,
          capturedByAccountId: actorAccountId,
          correlationId: cid,
        },
        update: {
          phoneE164: phone,
          whatsappE164: whatsapp,
          optInSms: dto.optInSms,
          optInWhatsapp: dto.optInWhatsapp,
          capturedByAccountId: actorAccountId,
          // A re-capture un-erases (the admin is re-establishing consent with a number).
          erasedAt: null,
        },
      });
      // PII-FREE audit (never the phone number) — in the same tx as the write.
      await this.audit.record(
        NotificationEvents.contactOptedIn({
          organizationId: orgId,
          actorAccountId,
          contactId: row.id,
          channels: optedInChannels,
          contactRef: refNumber !== null ? contactRefOf(refNumber) : 'none',
          correlationId: cid,
        }),
        tx,
      );
      return row;
    });

    return toDto(saved);
  }

  /** Withdraw opt-in on a subject (opt-out): clear both per-channel flags; audited. */
  async optOut(
    subject: { accountId?: string; guestIdentityId?: string },
    actorAccountId: string,
  ): Promise<RecipientContactDto> {
    const orgId = this.tenantPrisma.organizationId;
    const identityKey = this.identityKeyOrThrow(subject);
    const existing = await this.tenantPrisma.tenant.recipientContact.findUnique({
      where: {
        organizationId_resolvedIdentityKey: {
          organizationId: orgId,
          resolvedIdentityKey: identityKey,
        },
      },
    });
    if (existing === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOTIFICATION_NOT_FOUND',
        'no recipient contact for this subject',
      );
    }

    const cid = correlationId();
    const withdrawn: string[] = [];
    if (existing.optInSms) withdrawn.push('SMS');
    if (existing.optInWhatsapp) withdrawn.push('WHATSAPP');
    const refNumber = existing.phoneE164 ?? existing.whatsappE164;

    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await tx.recipientContact.update({
        where: { id: existing.id },
        data: { optInSms: false, optInWhatsapp: false },
      });
      await this.audit.record(
        NotificationEvents.contactOptedOut({
          organizationId: orgId,
          actorAccountId,
          contactId: row.id,
          channels: withdrawn,
          contactRef: refNumber !== null ? contactRefOf(refNumber) : 'none',
          correlationId: cid,
        }),
        tx,
      );
      return row;
    });

    return toDto(saved);
  }

  private identityKeyOrThrow(input: {
    accountId?: string | null | undefined;
    guestIdentityId?: string | null | undefined;
  }): string {
    const account = input.accountId ?? null;
    const guest = input.guestIdentityId ?? null;
    if ((account === null) === (guest === null)) {
      throw this.invalid('exactly one of accountId / guestIdentityId is required');
    }
    return resolvedIdentityKey({ accountId: account, guestIdentityId: guest });
  }

  private normalizeOrThrow(
    field: string,
    raw: string | null | undefined,
  ): string | null {
    try {
      return normalizeE164(raw);
    } catch {
      throw this.invalid(`${field} must be E.164 (e.g. +919876543210)`);
    }
  }

  private invalid(message: string): AppException {
    return new AppException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'RECIPIENT_CONTACT_INVALID',
      message,
    );
  }
}

/** Map a row → the MASKED DTO (the raw phone is NEVER returned). */
function toDto(row: RecipientContact): RecipientContactDto {
  return {
    id: row.id,
    accountId: row.accountId,
    guestIdentityId: row.guestIdentityId,
    resolvedIdentityKey: row.resolvedIdentityKey,
    phoneMasked: maskE164(row.phoneE164),
    whatsappMasked: maskE164(row.whatsappE164),
    optInSms: row.optInSms,
    optInWhatsapp: row.optInWhatsapp,
    erasedAt: row.erasedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
