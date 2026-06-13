import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  Prisma,
  type NotificationKind,
  type PrismaClient,
} from '@repo/database';
import { correlationId } from '@repo/shared';
import { Logger } from 'nestjs-pino';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { EMAIL_PORT, type EmailPort } from '../email/email.port.js';
import { PRISMA } from '../database/database.module.js';
import { isOptionalKind, type NotificationLocale } from './builtin-templates.js';
import { buildDedupeKey } from './notification-dedupe.js';
import { NotificationEvents } from './notification-events.js';
import { NotificationRenderService } from './notification-render.service.js';
import {
  COMMUNICATION_PREFERENCE_PORT,
  type CommunicationPreferencePort,
} from './ports/communication-preference.port.js';
import type { NotificationBranding } from './ports/notification-branding.port.js';
import {
  RECIPIENT_LOCALE_PORT,
  type RecipientLocalePort,
} from './ports/recipient-locale.port.js';

/**
 * Feature 017 (R13) — wrap the rendered body in the org's brand shell. The plain shell
 * (no brand fields) returns the body unchanged so 016's existing render is unaffected.
 * White-label removes the VideoMeet footer mark where licensed; the brand footer is
 * appended when configured. A logo line + a brand color marker are prepended when set.
 */
export function applyBrandShell(body: string, branding: NotificationBranding): string {
  const parts: string[] = [];
  if (branding.logoUrl !== undefined && branding.logoUrl !== '') {
    parts.push(`[logo:${branding.logoUrl}]`);
  }
  if (branding.organizationName !== '') {
    parts.push(branding.organizationName);
  }
  const header = parts.length > 0 ? `${parts.join(' ')}\n\n` : '';
  const footerLines: string[] = [];
  if (branding.footerText !== undefined && branding.footerText !== '') {
    footerLines.push(branding.footerText);
  }
  // The default VideoMeet mark is appended UNLESS white-label is in effect (FR-015).
  if (branding.whiteLabel !== true) {
    footerLines.push('Powered by VideoMeet');
  }
  const footer = footerLines.length > 0 ? `\n\n${footerLines.join('\n')}` : '';
  return `${header}${body}${footer}`;
}

/** One concrete recipient resolved by an adapter (the address is used transiently). */
export interface DeliveryRecipient {
  /** The raw address — used only to hand to EMAIL_PORT; NEVER persisted in clear. */
  readonly email: string;
  readonly displayName?: string | null | undefined;
  readonly accountId?: string | null | undefined;
  readonly guestId?: string | null | undefined;
  /** A locale override (e.g. from a stored preference); else resolved via the port. */
  readonly locale?: NotificationLocale | undefined;
}

export interface DeliverInput {
  readonly organizationId: string;
  readonly kind: NotificationKind;
  /** The logical source identity (occurrence/recording/certificate/billing-event/bucket). */
  readonly sourceRef: string;
  readonly recipients: readonly DeliveryRecipient[];
  /** Reminder offset (selects the state + becomes part of the dedupe key for reminders). */
  readonly offsetMinutes?: number | undefined;
  readonly placeholders: Readonly<Partial<Record<string, string>>>;
  /** When true a stale source (occurrence already started/ended) suppresses the send. */
  readonly stale?: boolean | undefined;
  readonly correlationId: string;
  /** Notable sends emit a `notification.sent` audit; ordinary reminders do not. */
  readonly auditNotable?: boolean | undefined;
}

export type DeliveryOutcome =
  | { readonly status: 'RENDERED'; readonly notificationLogId: string }
  | { readonly status: 'DEDUPED'; readonly notificationLogId: string }
  | { readonly status: 'SUPPRESSED'; readonly notificationLogId: string; readonly reason: string };

/**
 * T024 — the exactly-once delivery heart (R4). For each recipient:
 *   resolve locale → comm-preference gate (suppress OPTIONAL / honor REQUIRED) →
 *   render → GUARDED insert keyed by `dedupeKey` (on Prisma P2002 → de-duplicated
 *   no-op, the existing row IS the idempotency record) → "send" via EMAIL_PORT
 *   (NO-LIVE-SEND) → notable-audit.
 *
 * Recipient PII is minimized: `recipientRef` is a sha256-truncation of the lowercased
 * address (never stored in clear); operational logs carry only
 * `{ notificationLogId, kind, channel, status, correlationId }`.
 *
 * V2 (deferred, research R13): a BullMQ + Redis durable delayed-send queue for
 * retry durability + scale. MVP/V1 is inline delivery driven by 002's per-minute
 * sweeper + the dedupe-key unique guard — exactly-once without a queue.
 */
@Injectable()
export class NotificationDeliveryService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly render: NotificationRenderService,
    @Inject(EMAIL_PORT) private readonly email: EmailPort,
    @Inject(RECIPIENT_LOCALE_PORT)
    private readonly localePort: RecipientLocalePort,
    @Inject(COMMUNICATION_PREFERENCE_PORT)
    private readonly commPref: CommunicationPreferencePort,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  /** Deliver to every recipient; returns one outcome per recipient (in order). */
  async deliver(input: DeliverInput): Promise<DeliveryOutcome[]> {
    const outcomes: DeliveryOutcome[] = [];
    for (const recipient of input.recipients) {
      outcomes.push(await this.deliverOne(input, recipient));
    }
    return outcomes;
  }

  private async deliverOne(
    input: DeliverInput,
    recipient: DeliveryRecipient,
  ): Promise<DeliveryOutcome> {
    const recipientRef = recipientRefOf(recipient.email);
    const dedupeKey = buildDedupeKey({
      organizationId: input.organizationId,
      kind: input.kind,
      sourceRef: input.sourceRef,
      recipientRef,
      offsetMinutes: input.offsetMinutes,
    });

    const locale =
      recipient.locale ??
      (await this.localePort.resolve({
        organizationId: input.organizationId,
        recipientAccountId: recipient.accountId,
        recipientGuestId: recipient.guestId,
      }));

    const rendered = await this.render.render({
      organizationId: input.organizationId,
      kind: input.kind,
      locale,
      offsetMinutes: input.offsetMinutes,
      placeholders: input.placeholders,
    });

    // Suppression decisions (recorded, never silently dropped). A stale source
    // suppresses everything; a comm-preference suppresses OPTIONAL kinds only.
    let suppressReason: string | null = null;
    if (input.stale === true) {
      suppressReason = 'stale_source';
    } else if (isOptionalKind(input.kind)) {
      const decision = await this.commPref.evaluate({
        organizationId: input.organizationId,
        kind: input.kind,
        recipientAccountId: recipient.accountId,
        recipientGuestId: recipient.guestId,
      });
      if (!decision.allowed) {
        suppressReason = decision.reason ?? 'comm_preference';
      }
    }

    const status = suppressReason === null ? 'RENDERED' : 'SUPPRESSED';

    // GUARDED insert — the unique dedupeKey makes this exactly-once. A P2002 means a
    // prior attempt already recorded this logical notification → de-duplicated no-op.
    let row: { id: string };
    try {
      row = await this.prisma.notificationLog.create({
        data: {
          organizationId: input.organizationId,
          kind: input.kind,
          channel: 'EMAIL',
          state: rendered.state,
          locale: rendered.locale,
          dedupeKey,
          sourceRef: input.sourceRef,
          recipientRef,
          recipientDisplayName: recipient.displayName ?? null,
          recipientAccountId: recipient.accountId ?? null,
          recipientGuestId: recipient.guestId ?? null,
          status,
          renderedSubject: rendered.subject,
          renderedBody: rendered.body,
          reason: suppressReason,
          correlationId: input.correlationId,
        },
        select: { id: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.notificationLog.findUnique({
          where: { dedupeKey },
          select: { id: true },
        });
        this.logger.debug(
          {
            notificationLogId: existing?.id ?? null,
            kind: input.kind,
            channel: 'EMAIL',
            status: 'DEDUPED',
            correlationId: input.correlationId,
          },
          'notification de-duplicated (no second send)',
        );
        return { status: 'DEDUPED', notificationLogId: existing?.id ?? '' };
      }
      throw error;
    }

    if (suppressReason !== null) {
      await this.audit.record(
        NotificationEvents.suppressed({
          organizationId: input.organizationId,
          notificationLogId: row.id,
          kind: input.kind,
          reason: suppressReason,
          correlationId: input.correlationId,
        }),
      );
      this.logOps(row.id, input.kind, 'SUPPRESSED', input.correlationId);
      return { status: 'SUPPRESSED', notificationLogId: row.id, reason: suppressReason };
    }

    // NO-LIVE-SEND: the dev mailbox captures metadata; nothing is transmitted.
    // Feature 017 (T046) — render the org's brand fields into the email-shell body
    // (logo/colors/footer) when branding is configured; the plain shell otherwise.
    await this.email.sendRendered(recipient.email, {
      subject: rendered.subject,
      body: applyBrandShell(rendered.body, rendered.branding),
      locale: rendered.locale,
    });

    if (input.auditNotable === true) {
      await this.audit.record(
        NotificationEvents.sent({
          organizationId: input.organizationId,
          notificationLogId: row.id,
          kind: input.kind,
          channel: 'EMAIL',
          correlationId: input.correlationId,
        }),
      );
    }
    this.logOps(row.id, input.kind, 'RENDERED', input.correlationId);
    return { status: 'RENDERED', notificationLogId: row.id };
  }

  /** A fresh correlation id when an adapter has none (event-at-source paths). */
  newCorrelationId(): string {
    return correlationId();
  }

  /** PII-redacted operational log: NO clear email/name (FR-006/SC-006). */
  private logOps(
    notificationLogId: string,
    kind: NotificationKind,
    status: string,
    cid: string,
  ): void {
    this.logger.log(
      { notificationLogId, kind, channel: 'EMAIL', status, correlationId: cid },
      'notification delivery recorded',
    );
  }
}

/** A stable, non-reversible recipient reference: sha256(lowercased email), truncated. */
export function recipientRefOf(email: string): string {
  return createHash('sha256')
    .update(email.trim().toLowerCase())
    .digest('hex')
    .slice(0, 32);
}
