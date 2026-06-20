import { disconnectAll, getClient } from '@repo/database';
import { InMemoryEventBus, OutboxDispatcher, OutboxRepository } from '@repo/jobs';

import { handleCourseCompleted } from './subscribers/course-completed';
import {
  handleBillingInvoicePaid,
  handleBillingPaymentRefunded,
  handleGstDocumentRender,
} from './subscribers/gst';

/**
 * Deployable worker process units (§23). One image, mode-selected via WORKER_MODE:
 * worker | scheduler | webhook-consumer | search-indexer | analytics-ingestion.
 * The `worker` mode runs the transactional-outbox relay (Art. VII/XIV). Other modes are wired by the
 * features that own them (notifications, search, analytics, integrations). Run via tsx.
 */
type Mode = 'worker' | 'scheduler' | 'webhook-consumer' | 'search-indexer' | 'analytics-ingestion';

const MODE = (process.env.WORKER_MODE ?? 'worker') as Mode;
const RELAY_INTERVAL_MS = Number(process.env.OUTBOX_RELAY_INTERVAL_MS ?? 1000);

const log = (msg: string): void => {
  process.stdout.write(`[worker:${MODE}] ${msg}\n`);
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const startOutboxRelay = (): (() => Promise<void>) => {
  const bus = new InMemoryEventBus();
  // Single-owner subscribers (Art. XIV). A second registration for the same event type throws by design.
  bus.register('CourseCompleted', handleCourseCompleted()); // 034 → cert (020) + gamification (024) + notify (021/033)
  // 038 GST: finalize on settle, credit-note on refund, render the document, each a single owner.
  bus.register('BillingInvoicePaid', handleBillingInvoicePaid());
  bus.register('BillingPaymentRefunded', handleBillingPaymentRefunded());
  bus.register('TaxInvoiceFinalized', handleGstDocumentRender());
  bus.register('CreditNoteIssued', handleGstDocumentRender());

  const dispatcher = new OutboxDispatcher(
    new OutboxRepository(getClient('primary')),
    async (row) => {
      try {
        // Stamp the outbox row id into correlationId so the subscriber's runOnce dedup key is the row id.
        await bus.dispatch({
          ...row.envelope,
          correlationId: row.envelope.correlationId ?? row.id,
        });
      } catch (e) {
        // Unknown event types have no owner yet (features register theirs as they ship); skip them, but
        // re-throw a known subscriber's failure so the dispatcher retries/DLQs it (Art. VII).
        if (e instanceof Error && e.message.startsWith('No subscriber registered')) {
          log(`no subscriber for ${row.envelope.eventType} — skipping`);
          return;
        }
        throw e;
      }
    },
  );

  let running = true;
  const loop = async (): Promise<void> => {
    while (running) {
      try {
        await dispatcher.tick(50);
      } catch (e) {
        log(`relay error: ${e instanceof Error ? e.message : String(e)}`);
      }
      await sleep(RELAY_INTERVAL_MS);
    }
  };
  void loop();

  return async () => {
    running = false;
    await disconnectAll();
  };
};

async function main(): Promise<void> {
  log('starting');
  let stop: () => Promise<void> = async () => undefined;

  if (MODE === 'worker') {
    stop = startOutboxRelay();
    log(`outbox relay running every ${RELAY_INTERVAL_MS}ms`);
  } else {
    log('mode reserved — wired by the owning feature');
  }

  const shutdown = (): void => {
    log('shutting down');
    void stop().then(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void main();
