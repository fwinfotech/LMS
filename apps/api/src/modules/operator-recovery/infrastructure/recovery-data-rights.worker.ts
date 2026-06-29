import { Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { getClient } from '@repo/database';
import {
  type EventEnvelope,
  InMemoryEventBus,
  OutboxDispatcher,
  OutboxRepository,
  runOnce,
} from '@repo/jobs';

import { AppConfigService } from '../../../config/app-config.service';
import { ErasureExecutor } from '../../consent/application/erasure-executor.service';
import { ExportFulfiller } from '../../consent/application/export-fulfiller.service';
import { HeldErasureEscalationService } from '../../data-rights-completeness/application/held-erasure-escalation.service';

interface RequestEventPayload {
  readonly subjectId: string;
  readonly requestId: string;
}

/**
 * 053 — CLOSES the 037 seam. 037 built `ExportFulfiller`/`ErasureExecutor`/`HeldErasureEscalationService`
 * but left them direct-call-only (no worker subscriber, no cron). This service:
 *
 *  (a) registers a SINGLE-OWNER (Art. XIV) outbox subscriber for `DataExportRequested` and
 *      `ErasureRequested` that invokes the real 037 executors OFF the request path, each wrapped in
 *      `runOnce`/`ProcessedMessage` so a redelivered (or operator-replayed) event drives fulfilment
 *      exactly once (FR-003/009, INV-3/5); and
 *  (b) schedules `HeldErasureEscalationService.sweep` on an injected-clock interval so a held erasure that
 *      overruns its SLA is escalated, never stalling silently (037 FR-016).
 *
 * The relay loop and the sweep timer are inert under test (`NODE_ENV=test`) so suites drive the handlers
 * and sweep deterministically; `handleRequestEvent` and the sweep are independently callable + tested.
 */
@Injectable()
export class RecoveryDataRightsWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private dispatcher: OutboxDispatcher | null = null;
  private relayTimer: NodeJS.Timeout | null = null;
  private escalationTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly exportFulfiller: ExportFulfiller,
    private readonly erasureExecutor: ErasureExecutor,
    private readonly escalation: HeldErasureEscalationService,
    private readonly config: AppConfigService,
  ) {
    this.buildBus();
  }

  /** The single-owner bus + dispatcher; built eagerly so tests can dispatch into it without the loop. */
  private buildBus(): void {
    const bus = new InMemoryEventBus();
    const handler = this.handleRequestEvent.bind(this);
    bus.register('DataExportRequested', handler);
    bus.register('ErasureRequested', handler);
    this.dispatcher = new OutboxDispatcher(
      new OutboxRepository(getClient('primary')),
      async (row) => {
        try {
          await bus.dispatch({
            ...row.envelope,
            correlationId: row.envelope.correlationId ?? row.id,
          });
        } catch (e) {
          // Foreign events have no owner on THIS bus — skip them (the worker relay owns the rest).
          if (e instanceof Error && e.message.startsWith('No subscriber registered')) return;
          throw e;
        }
      },
      // Claim ONLY the two data-rights events this relay owns. Previously this relay (and the apps/worker
      // relay) claimed any pending row from the shared outbox_event table and silently dropped foreign-
      // owned ones — racing away GDPR export/erasure + GST invoice events (review C3).
      { ownedEventTypes: bus.eventTypes() },
    );
  }

  /**
   * The single-owner subscriber for the two data-rights request events. `runOnce` keyed on the envelope's
   * dedup id makes the executor invocation effectively-once; the executors are themselves idempotent on
   * `completed`, so a replay never produces a second export copy or a partial re-erase.
   */
  async handleRequestEvent(envelope: EventEnvelope): Promise<void> {
    const payload = envelope.payload as unknown as RequestEventPayload;
    const tenantId = envelope.tenantId;
    if (!tenantId) return;
    const messageId = envelope.correlationId ?? envelope.aggregateId;
    if (envelope.eventType === 'DataExportRequested') {
      await runOnce(messageId, 'recovery-export-fulfil', async () => {
        await this.exportFulfiller.fulfill(tenantId, payload.requestId);
      });
    } else {
      await runOnce(messageId, 'recovery-erasure-execute', async () => {
        await this.erasureExecutor.execute(tenantId, payload.requestId);
      });
    }
  }

  /** One drain of the data-rights events from the outbox (test + production share this step). */
  async tickOnce(batchSize = 50): Promise<{ processed: number; failed: number }> {
    if (!this.dispatcher) throw new Error('dispatcher not built');
    return this.dispatcher.tick(batchSize);
  }

  /** Escalate held erasures past SLA (037 FR-016). Injected clock → deterministic under test. */
  async runEscalationSweep(): Promise<{ escalated: number; requestIds: string[] }> {
    return this.escalation.sweep();
  }

  onApplicationBootstrap(): void {
    if (this.config.nodeEnv === 'test') return; // suites drive the handlers/sweep directly
    const relayMs = Number(process.env.RECOVERY_RELAY_INTERVAL_MS ?? 1000);
    const escalationMs = Number(process.env.RECOVERY_ESCALATION_INTERVAL_MS ?? 3_600_000);
    this.relayTimer = setInterval(() => {
      void this.tickOnce().catch(() => undefined);
    }, relayMs);
    this.escalationTimer = setInterval(() => {
      void this.runEscalationSweep().catch(() => undefined);
    }, escalationMs);
  }

  onModuleDestroy(): void {
    if (this.relayTimer) clearInterval(this.relayTimer);
    if (this.escalationTimer) clearInterval(this.escalationTimer);
  }
}
