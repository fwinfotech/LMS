import { disconnectAll, getClient } from '@repo/database';
import { InMemoryEventBus, OutboxDispatcher, OutboxRepository } from '@repo/jobs';

import { runLapseSweep, runRenewalSweep } from './billing-lifecycle/billing-lifecycle-tick';
import { drainSearchIndex, reindexAllCourses } from './modes/search-indexer.mode';
import { runProvisionTick } from './modules/live-sessions/provision-tick';
import { handleNotificationEvent } from './modules/notifications/notification-outbox-subscriber';
import { fireDueReminders, planReminders } from './modules/notifications/reminder-tick';
import { runSendTick } from './modules/notifications/send-tick';
import { handleCourseCompleted } from './subscribers/course-completed';
import {
  handleBillingInvoicePaid,
  handleBillingPaymentRefunded,
  handleGstDocumentRender,
} from './subscribers/gst';
import { handleSubmissionReceived } from './subscribers/integrity';
import { handleSearchIndexEvent } from './subscribers/search-index';

/**
 * Deployable worker process units (§23). One image, mode-selected via WORKER_MODE:
 * worker | scheduler | webhook-consumer | search-indexer | analytics-ingestion.
 * The `worker` mode runs the transactional-outbox relay (Art. VII/XIV). Other modes are wired by the
 * features that own them (notifications, search, analytics, integrations). Run via tsx.
 */
type Mode =
  | 'worker'
  | 'notifications'
  | 'scheduler'
  | 'billing-lifecycle'
  | 'webhook-consumer'
  | 'search-indexer'
  | 'live-sessions-provisioner'
  | 'analytics-ingestion';

const MODE = (process.env.WORKER_MODE ?? 'worker') as Mode;
const RELAY_INTERVAL_MS = Number(process.env.OUTBOX_RELAY_INTERVAL_MS ?? 1000);
const SEND_TICK_INTERVAL_MS = Number(process.env.NOTIFICATIONS_SEND_INTERVAL_MS ?? 2000);
const REMINDER_TICK_INTERVAL_MS = Number(process.env.REMINDER_TICK_INTERVAL_MS ?? 30000);
const BILLING_TICK_INTERVAL_MS = Number(process.env.BILLING_LIFECYCLE_INTERVAL_MS ?? 3600000);
const SEARCH_INDEXER_INTERVAL_MS = Number(process.env.SEARCH_INDEXER_INTERVAL_MS ?? 2000);
const LIVE_PROVISION_INTERVAL_MS = Number(process.env.LIVE_PROVISION_INTERVAL_MS ?? 15000);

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
  // 045 academic-integrity: the single owner of SubmissionReceived for originality checking (Art. XIV).
  bus.register('SubmissionReceived', handleSubmissionReceived());
  // 047 search-engine-ranking: the SINGLE owner of course/rating change → search index update (Art. XIV).
  // Each maps to one SearchIndexUpdate ledger row; the `search-indexer` mode drains it into the index.
  const indexEvent = handleSearchIndexEvent();
  bus.register('CoursePublished', indexEvent); // 011 → upsert document
  bus.register('CourseUnpublished', indexEvent); // 011 → remove document
  bus.register('CourseReviewed', indexEvent); // 048 → refresh the rating snapshot in the document
  // 033 notifications: the SINGLE owner that turns the six in-scope events into notifications (Art. XIV).
  const notify = handleNotificationEvent();
  bus.register('LearnerEnrolled', notify); // 015 enrollment
  bus.register('GradeCalculated', notify); // 019 grading
  bus.register('CertificateIssued', notify); // 020 certificates
  bus.register('BadgeAwarded', notify); // 024 gamification (event added by 033)
  bus.register('AnnouncementPosted', notify); // 022 announcements (event added by 033)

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
    // Claim only the event types this relay owns — the recovery relay (data-rights events) shares the same
    // outbox table, and a relay must never claim + drop another relay's events (review C3).
    { ownedEventTypes: bus.eventTypes() },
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

/** A generic interval loop that runs `step` every `intervalMs` and stops cleanly. */
const startIntervalLoop = (
  intervalMs: number,
  step: () => Promise<void>,
): (() => Promise<void>) => {
  let running = true;
  const loop = async (): Promise<void> => {
    while (running) {
      try {
        await step();
      } catch (e) {
        log(`tick error: ${e instanceof Error ? e.message : String(e)}`);
      }
      await sleep(intervalMs);
    }
  };
  void loop();
  return async () => {
    running = false;
    await disconnectAll();
  };
};

/**
 * 033 `notifications` mode — drains the contact-channel send queue (claimed DeliveryAttempts through the
 * default logging notifier, consent/suppression-gated). The event→notification fan-out itself runs in the
 * `worker` relay (the single-owner subscriber registered above), so this mode only sends.
 */
const startNotificationsSender = (): (() => Promise<void>) =>
  startIntervalLoop(SEND_TICK_INTERVAL_MS, async () => {
    await runSendTick(getClient('primary'));
  });

/**
 * 033 `scheduler` mode — plans the 24h/1h reminders from upcoming due dates and fires due, un-fired ones
 * (FOR UPDATE SKIP LOCKED), idempotent per (tenant,recipient,assessment,leadTime). Uses the injected clock
 * boundary (`new Date()` here is the mode's clock; the api use cases inject a testable Clock).
 */
const startScheduler = (): (() => Promise<void>) =>
  startIntervalLoop(REMINDER_TICK_INTERVAL_MS, async () => {
    const now = new Date();
    await planReminders(now, getClient('primary'));
    await fireDueReminders(now, getClient('primary'));
  });

/**
 * 042 `billing-lifecycle` mode — the daily money-lifecycle sweeps (renewal + lapse). Each per-entity effect
 * is wrapped in `runOnce` (idempotent under re-run/redelivery, INV-R10); due rows are claimed FOR UPDATE
 * SKIP LOCKED (no double-claim); the dunning-retry settlement reuses the same exactly-once payment write
 * 029 uses. `new Date()` here is the mode's clock (the api use cases inject a testable Clock).
 */
const startBillingLifecycle = (): (() => Promise<void>) =>
  startIntervalLoop(BILLING_TICK_INTERVAL_MS, async () => {
    const now = new Date();
    await runRenewalSweep(getClient('primary'))(now);
    await runLapseSweep(getClient('primary'))(now);
  });

/**
 * 047 `search-indexer` mode — drains pending `SearchIndexUpdate`s into the `search_document` index every
 * SEARCH_INDEXER_INTERVAL_MS (Art. VII; the search read path never blocks on this). On boot, when
 * SEARCH_REINDEX=all, it first backfills the whole published catalogue. This is the only writer of the
 * index; the relay (worker mode) only records ledger rows.
 */
const startSearchIndexer = (): (() => Promise<void>) => {
  if ((process.env.SEARCH_REINDEX ?? '') === 'all') {
    void reindexAllCourses(getClient('primary'))
      .then((n) => log(`reindexed ${n} published courses`))
      .catch((e) => log(`reindex error: ${e instanceof Error ? e.message : String(e)}`));
  }
  return startIntervalLoop(SEARCH_INDEXER_INTERVAL_MS, async () => {
    await drainSearchIndex(getClient('primary'));
  });
};

/**
 * 043 `live-sessions-provisioner` mode — retries the conferencing-provider createMeeting for live sessions
 * left `pending_provider` after a momentary provider outage at schedule time (FR-002). Claims due rows
 * FOR UPDATE SKIP LOCKED (no double-provision); a persistent failure leaves the session pending, never
 * lost. `new Date()` here is the mode's clock (api use cases inject a testable Clock).
 */
const startLiveSessionsProvisioner = (): (() => Promise<void>) =>
  startIntervalLoop(LIVE_PROVISION_INTERVAL_MS, async () => {
    await runProvisionTick(getClient('primary'));
  });

async function main(): Promise<void> {
  log('starting');
  let stop: () => Promise<void> = async () => undefined;

  if (MODE === 'worker') {
    stop = startOutboxRelay();
    log(`outbox relay running every ${RELAY_INTERVAL_MS}ms`);
  } else if (MODE === 'notifications') {
    stop = startNotificationsSender();
    log(`notifications send loop running every ${SEND_TICK_INTERVAL_MS}ms`);
  } else if (MODE === 'scheduler') {
    stop = startScheduler();
    log(`reminder scheduler running every ${REMINDER_TICK_INTERVAL_MS}ms`);
  } else if (MODE === 'billing-lifecycle') {
    stop = startBillingLifecycle();
    log(`billing-lifecycle sweeps running every ${BILLING_TICK_INTERVAL_MS}ms`);
  } else if (MODE === 'search-indexer') {
    stop = startSearchIndexer();
    log(`search indexer draining every ${SEARCH_INDEXER_INTERVAL_MS}ms`);
  } else if (MODE === 'live-sessions-provisioner') {
    stop = startLiveSessionsProvisioner();
    log(`live-sessions provisioner running every ${LIVE_PROVISION_INTERVAL_MS}ms`);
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
