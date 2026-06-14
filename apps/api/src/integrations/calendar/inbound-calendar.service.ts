import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import {
  correlationId,
  inboundCalendarEventSchema,
  stableStringify,
} from '@repo/shared';
import { AuditRecorder } from '../../audit/audit-recorder.service.js';
import { AppException } from '../../common/app.exception.js';
import { PRISMA } from '../../database/database.module.js';
import { IntegrationEvents } from '../integration-events.js';

export type InboundOutcome = 'applied' | 'noop' | 'ignored';

/**
 * T049 — the inbound calendar boundary (feature 019, US5; the billing/notification
 * inbound precedent). The fail-closed, exactly-once pipeline:
 *   (1) load the CalendarConnection by id (the @Public boundary — raw client, not
 *       tenant-scoped; unknown/disconnected → ignored, no row);
 *   (2) verify the SENDER signature FIRST (HMAC over canonical bytes with the
 *       per-connection inbound secret; bad/missing → reject INVALID_TOKEN,
 *       record integration.inbound_rejected, no business logic);
 *   (3) Zod-parse via inboundCalendarEventSchema (malformed → INBOUND_VALIDATION_FAILED,
 *       recorded);
 *   (4) resolve the org from the STORED connection (never client-asserted);
 *   (5) in one tx insert the unique ProcessedInboundEvent (CALENDAR, externalEventId)
 *       (a duplicate → caught P2002 → noop), apply the recorded external change
 *       WITHOUT overriding VideoMeet authority for VideoMeet-owned meetings (R8).
 */
@Injectable()
export class InboundCalendarService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  private verifySignature(
    rawBody: string,
    secret: string,
    presented: string,
  ): boolean {
    if (presented.length === 0) return false;
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const presentedHex = presented.startsWith('sha256=')
      ? presented.slice(7)
      : presented;
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(presentedHex, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async apply(
    connectionId: string,
    body: unknown,
    signatureHeader: string,
  ): Promise<InboundOutcome> {
    const cid = correlationId();

    // (1) Resolve the connection by the stored id (raw client — @Public boundary).
    const connection = await this.prisma.calendarConnection.findUnique({
      where: { id: connectionId },
    });
    if (connection === null || connection.status !== 'CONNECTED') {
      // Unknown / disconnected — ignored (never a row). org unknown → org-less audit.
      await this.audit.record(
        IntegrationEvents.inboundRejected({
          organizationId: connection?.organizationId ?? null,
          correlationId: cid,
          connectionId,
          reason: 'unknown_or_disconnected',
        }),
      );
      return 'ignored';
    }

    // The signature is computed over the canonical re-serialization of the parsed
    // body (the sender signs the same canonical form, robust without a raw-body parser
    // while still rejecting any mutation — the billing-webhook precedent).
    const canonical = stableStringify(body ?? {});

    // (2) Verify the SENDER signature FIRST — before any business logic.
    if (!this.verifySignature(canonical, connection.inboundSecret, signatureHeader)) {
      await this.audit.record(
        IntegrationEvents.inboundRejected({
          organizationId: connection.organizationId,
          correlationId: cid,
          connectionId,
          reason: 'bad_signature',
        }),
      );
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_TOKEN',
        'Invalid inbound signature',
      );
    }

    // (3) Zod-validate the payload BEFORE any logic.
    const parsed = inboundCalendarEventSchema.safeParse(body);
    if (!parsed.success) {
      await this.audit.record(
        IntegrationEvents.inboundRejected({
          organizationId: connection.organizationId,
          correlationId: cid,
          connectionId,
          reason: 'malformed_payload',
        }),
      );
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'INBOUND_VALIDATION_FAILED',
        'Inbound payload failed validation',
      );
    }
    const event = parsed.data;

    // (4)+(5) exactly-once apply in one tx (org resolved from the STORED connection).
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.processedInboundEvent.create({
          data: {
            source: 'CALENDAR',
            externalEventId: event.externalEventId,
            organizationId: connection.organizationId,
            correlationId: cid,
          },
        });
        // Apply the recorded external change. VideoMeet is authoritative for
        // VideoMeet-owned meetings (R8) — an inbound change is RECORDED (the reconcile
        // mapping is the source of truth) but never overrides VideoMeet state. The
        // mapping is touched to record the inbound observation when one exists.
        if (event.changeType === 'cancelled') {
          await tx.calendarSyncMapping.updateMany({
            where: {
              organizationId: connection.organizationId,
              connectionId: connection.id,
              externalEventId: event.externalEventId,
            },
            data: { lastSyncedAt: new Date() },
          });
        }
        await this.audit.record(
          IntegrationEvents.calendarReconciled({
            organizationId: connection.organizationId,
            correlationId: cid,
            mappingId: connection.id,
            newValue: {
              source: 'inbound',
              externalEventId: event.externalEventId,
              changeType: event.changeType,
            },
          }),
          tx,
        );
        return 'applied' as const;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Duplicate (CALENDAR, externalEventId) — already applied; idempotent no-op.
        return 'noop';
      }
      throw error;
    }
  }
}
