import { Inject, Injectable } from '@nestjs/common';
import {
  Prisma,
  type BreachAudience,
  type BreachRecipientKind,
  type NotificationKind,
  type PrismaClient,
} from '@repo/database';
import { Logger } from 'nestjs-pino';
import { PRISMA } from '../database/database.module.js';
import {
  NotificationDeliveryService,
  recipientRefOf,
  type DeliveryRecipient,
} from '../notifications/notification-delivery.service.js';
import { NotificationRecipientsService } from '../notifications/notification-recipients.service.js';

/** The synthetic Board recipient ref used to key the Board dispatch dedupe row. */
const BOARD_RECIPIENT_REF = 'board';

/** The per-incident dispatch result counts (counts only — PII-free). */
export interface BreachDispatchCounts {
  recorded: number;
  deduped: number;
  suppressed: number;
}

/**
 * Feature 022 — the breach-notice dispatcher (DPDP s.8(6)). A SINGLETON that, for the
 * Data Protection Board + each affected principal, writes ONE append-only
 * BreachNotification evidence row keyed by a deterministic dedupeKey
 * (`{incidentId}:{audience}:{recipientRef}`) and delivers the notice through the
 * UNCHANGED 016 delivery seam (NotificationDeliveryService.deliver, no-live-send).
 *
 * Idempotency (FR-005): COMPUTE-THEN-CREATE. We call the 016 deliver() FIRST (its own
 * NotificationLog.dedupeKey @@unique makes the send exactly-once — a retry returns the
 * SAME log id with NO second send), then write ONE append-only BreachNotification row
 * carrying the resolved notificationLogId + outcome. The BreachNotification.dedupeKey
 * @@unique guard makes the ledger write itself exactly-once — a P2002 means a prior notify
 * already recorded this (incident, audience, recipient) → DEDUPED, the existing row IS the
 * evidence. The row is NEVER updated (the breach_notification append-only trigger refuses
 * UPDATE/DELETE) — this is the deliberate erasure_execution compute-then-create split.
 *
 * The board address is a synthetic, non-routable env-configured address (no-live-send).
 */
@Injectable()
export class BreachNotificationDispatcher {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly delivery: NotificationDeliveryService,
    private readonly recipients: NotificationRecipientsService,
    private readonly logger: Logger,
  ) {}

  /** Dispatch the single Board notice for an incident (idempotent). */
  async dispatchBoard(input: {
    organizationId: string;
    incidentId: string;
    reference: string;
    organizationName: string;
    boardAddress: string;
    correlationId: string;
  }): Promise<BreachDispatchCounts> {
    const counts: BreachDispatchCounts = { recorded: 0, deduped: 0, suppressed: 0 };
    const recipient: DeliveryRecipient = { email: input.boardAddress };
    await this.dispatchOne({
      organizationId: input.organizationId,
      incidentId: input.incidentId,
      reference: input.reference,
      organizationName: input.organizationName,
      audience: 'BOARD',
      recipientKind: 'BOARD',
      recipientRef: BOARD_RECIPIENT_REF,
      recipientAccountId: null,
      recipientGuestId: null,
      kind: 'BREACH_BOARD_NOTICE',
      recipient,
      correlationId: input.correlationId,
      counts,
    });
    return counts;
  }

  /** Dispatch one notice per affected principal (idempotent across re-fires). */
  async dispatchPrincipals(input: {
    organizationId: string;
    incidentId: string;
    reference: string;
    organizationName: string;
    accountIds: readonly string[];
    guestIds: readonly string[];
    correlationId: string;
  }): Promise<BreachDispatchCounts> {
    const counts: BreachDispatchCounts = { recorded: 0, deduped: 0, suppressed: 0 };

    for (const accountId of input.accountIds) {
      const recipient = await this.recipients.accountRecipient(accountId);
      if (recipient === null) continue; // resolved away (erased account) — never re-contacted
      await this.dispatchOne({
        organizationId: input.organizationId,
        incidentId: input.incidentId,
        reference: input.reference,
        organizationName: input.organizationName,
        audience: 'PRINCIPAL',
        recipientKind: 'ACCOUNT',
        recipientRef: `acct:${accountId}`,
        recipientAccountId: accountId,
        recipientGuestId: null,
        kind: 'BREACH_PRINCIPAL_NOTICE',
        recipient,
        correlationId: input.correlationId,
        counts,
      });
    }

    for (const guestId of input.guestIds) {
      const recipient = await this.recipients.guestRecipient(guestId);
      if (recipient === null) continue;
      await this.dispatchOne({
        organizationId: input.organizationId,
        incidentId: input.incidentId,
        reference: input.reference,
        organizationName: input.organizationName,
        audience: 'PRINCIPAL',
        recipientKind: 'GUEST',
        recipientRef: `guest:${guestId}`,
        recipientAccountId: null,
        recipientGuestId: guestId,
        kind: 'BREACH_PRINCIPAL_NOTICE',
        recipient,
        correlationId: input.correlationId,
        counts,
      });
    }

    return counts;
  }

  /** The dedupe key shape — `{incidentId}:{audience}:{recipientRef}` (FR-005). */
  static dedupeKey(
    incidentId: string,
    audience: BreachAudience,
    recipientRef: string,
  ): string {
    return `${incidentId}:${audience}:${recipientRef}`;
  }

  private async dispatchOne(input: {
    organizationId: string;
    incidentId: string;
    reference: string;
    organizationName: string;
    audience: BreachAudience;
    recipientKind: BreachRecipientKind;
    recipientRef: string;
    recipientAccountId: string | null;
    recipientGuestId: string | null;
    kind: NotificationKind;
    recipient: DeliveryRecipient;
    correlationId: string;
    counts: BreachDispatchCounts;
  }): Promise<void> {
    const dedupeKey = BreachNotificationDispatcher.dedupeKey(
      input.incidentId,
      input.audience,
      input.recipientRef,
    );

    // COMPUTE: deliver through the 016 seam FIRST. The 016 NotificationLog.dedupeKey makes
    // the send exactly-once — a retry returns the SAME log id with NO second send. The raw
    // address is PII-minimized into recipientRef by 016 and never persists in clear.
    const outcomes = await this.delivery.deliver({
      organizationId: input.organizationId,
      kind: input.kind,
      sourceRef: `breach:${input.incidentId}:${recipientRefOf(input.recipient.email)}`,
      recipients: [input.recipient],
      placeholders: {
        organizationName: input.organizationName,
        reference: input.reference,
      },
      correlationId: input.correlationId,
      auditNotable: true,
    });
    const outcome = outcomes[0];
    const notificationLogId = outcome?.notificationLogId ?? null;
    const suppressed = outcome?.status === 'SUPPRESSED';
    const reason = outcome?.status === 'SUPPRESSED' ? outcome.reason : null;

    // CREATE: write ONE append-only evidence row carrying the resolved log id + outcome.
    // The @@unique dedupeKey makes this exactly-once — a P2002 means a prior notify already
    // recorded this recipient → DEDUPED no-op (the existing row IS the evidence). The row
    // is NEVER updated afterwards (the append-only trigger refuses UPDATE/DELETE).
    try {
      await this.prisma.breachNotification.create({
        data: {
          organizationId: input.organizationId,
          incidentId: input.incidentId,
          audience: input.audience,
          recipientKind: input.recipientKind,
          recipientAccountId: input.recipientAccountId,
          recipientGuestId: input.recipientGuestId,
          notificationLogId,
          dedupeKey,
          status: suppressed ? 'SUPPRESSED' : 'RECORDED',
          reason,
          correlationId: input.correlationId,
        },
        select: { id: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        input.counts.deduped += 1;
        this.logger.debug(
          {
            incidentId: input.incidentId,
            audience: input.audience,
            recipientKind: input.recipientKind,
            status: 'DEDUPED',
            correlationId: input.correlationId,
          },
          'breach notice de-duplicated (no second ledger row)',
        );
        return;
      }
      throw error;
    }

    if (suppressed) {
      input.counts.suppressed += 1;
    } else {
      input.counts.recorded += 1;
    }
  }
}
