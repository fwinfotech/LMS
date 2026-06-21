import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { MeteringEvents } from './metering-events.js';

/**
 * Feature 040 (T009) — the DunningService: the server-authoritative failed-payment dunning
 * control plane (FR-006). NOT request-scoped (it writes inside the webhook's `tx`, scoping by an
 * explicit organizationId, outside any HTTP request — the InvoiceIssuer precedent) so it must NOT
 * inject TenantPrismaService.
 *
 * EXACTLY-ONCE: a PAYMENT_FAILED opens an OPEN (RETRYING) schedule via a CREATE on the
 * @@unique([subscriptionId, status]) — a replayed PAYMENT_FAILED that tries to open a SECOND
 * RETRYING row is a CAUGHT P2002 idempotent no-op (one schedule per failure, SC-003). A
 * PAYMENT_SUCCEEDED recovers the OPEN schedule (RETRYING → RECOVERED) so a future failure can open
 * a fresh one. All effects run inside the webhook's exactly-once transaction (the
 * ProcessedWebhookEvent ledger guarantees the whole apply runs at most once). Emits dunning.opened
 * / dunning.recovered (actorType:'SYSTEM') in the SAME transaction — no unaudited path.
 */
@Injectable()
export class DunningService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * Open a dunning schedule on a failed payment. Idempotent: when an OPEN (RETRYING) schedule
   * already exists for the subscription, this is a no-op (the replayed-failure guard). Returns the
   * schedule id when newly opened, else null.
   */
  async openOnFailure(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      subscriptionId: string;
      correlationId: string;
      at?: Date;
    },
  ): Promise<string | null> {
    const { organizationId, subscriptionId, correlationId } = params;
    const at = params.at ?? new Date();
    const maxAttempts = this.env.dunningMaxAttempts;
    const nextAttemptAt = new Date(
      at.getTime() + this.backoffSeconds(1) * 1000,
    );
    try {
      const schedule = await tx.dunningSchedule.create({
        data: {
          organizationId,
          subscriptionId,
          status: 'RETRYING',
          attempt: 0,
          maxAttempts,
          nextAttemptAt,
          openedAt: at,
          lastReason: 'PAYMENT_FAILED',
          correlationId,
        },
      });
      await this.audit.record(
        MeteringEvents.dunningOpened({
          organizationId,
          correlationId,
          scheduleId: schedule.id,
          maxAttempts,
        }),
        tx,
      );
      return schedule.id;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // An OPEN schedule already exists for this subscription — idempotent no-op (SC-003).
        return null;
      }
      throw error;
    }
  }

  /**
   * Recover the OPEN dunning schedule on a successful payment (RETRYING → RECOVERED), freeing the
   * single-OPEN slot. Idempotent: a no-op when no OPEN schedule exists. Returns true when one was
   * recovered.
   */
  async recoverOnSuccess(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      subscriptionId: string;
      correlationId: string;
      at?: Date;
    },
  ): Promise<boolean> {
    const { organizationId, subscriptionId, correlationId } = params;
    const at = params.at ?? new Date();
    const open = await tx.dunningSchedule.findUnique({
      where: { subscriptionId_status: { subscriptionId, status: 'RETRYING' } },
    });
    if (open === null) return false;
    // GUARDED transition — only flip the row that is still RETRYING (the @@unique change frees the
    // slot; a RECOVERED row no longer collides with a future open).
    const result = await tx.dunningSchedule.updateMany({
      where: { id: open.id, status: 'RETRYING' },
      data: { status: 'RECOVERED', resolvedAt: at, lastReason: 'PAYMENT_SUCCEEDED' },
    });
    if (result.count !== 1) return false;
    await this.audit.record(
      MeteringEvents.dunningRecovered({
        organizationId,
        correlationId,
        scheduleId: open.id,
      }),
      tx,
    );
    return true;
  }

  /** Exponential backoff (seconds): base × 2^(attempt-1). attempt is 1-based. */
  backoffSeconds(attempt: number): number {
    return this.env.dunningBackoffBaseSec * 2 ** Math.max(0, attempt - 1);
  }
}
