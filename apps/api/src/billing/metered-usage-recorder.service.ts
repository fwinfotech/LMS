import { Injectable } from '@nestjs/common';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { MeteringEvents } from './metering-events.js';

/**
 * Feature 040 (T006) — the MeteredUsageRecorder: the single write seam for an APPEND-ONLY
 * MeteredUsage fact (FR-003/FR-004). NOT request-scoped (it writes inside the caller's `tx`,
 * scoping by an explicit organizationId, outside any HTTP request — the InvoiceIssuer/
 * GstInvoicingService precedent) so it must NOT inject TenantPrismaService.
 *
 * IDEMPOTENT per (organizationId, meter, periodKey, sourceRef): the row is created on first sight
 * and a re-run of the SAME window is a CAUGHT P2002 no-op — the metering sweep can re-run any
 * number of times and NEVER double-counts (SC-001). The append-only DB trigger refuses any UPDATE/
 * DELETE, so a correction is a NEW period/source row, never an edit. Emits metering.usage_recorded
 * (actorType:'SYSTEM') in the SAME transaction — no unaudited path. Quantities are integer
 * micro-units (BigInt).
 */
@Injectable()
export class MeteredUsageRecorder {
  constructor(private readonly audit: AuditRecorder) {}

  /**
   * Record (idempotently) one usage counter. Returns `true` when a NEW row was written, `false`
   * when the (org, meter, period, sourceRef) was already recorded (the caught-duplicate no-op).
   */
  async record(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      meter: 'SFU_PARTICIPANT_MINUTES' | 'RECORDING_GB_STORED' | 'AI_TRANSCRIPTION_TOKENS';
      periodKey: string;
      quantityMicro: bigint;
      sourceRef: string;
      correlationId: string;
    },
  ): Promise<boolean> {
    const { organizationId, meter, periodKey, quantityMicro, sourceRef, correlationId } =
      params;
    try {
      const row = await tx.meteredUsage.create({
        data: {
          organizationId,
          meter,
          periodKey,
          quantityMicro,
          sourceRef,
          correlationId,
        },
      });
      await this.audit.record(
        MeteringEvents.usageRecorded({
          organizationId,
          correlationId,
          meteredUsageId: row.id,
          meter,
          periodKey,
          quantityMicro,
        }),
        tx,
      );
      return true;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Already recorded for this (org, meter, period, sourceRef) — idempotent no-op (SC-001).
        return false;
      }
      throw error;
    }
  }
}
