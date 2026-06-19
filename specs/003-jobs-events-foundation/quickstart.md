# Quickstart: Jobs & Events Foundation

**Feature ID:** `003-jobs-events-foundation` · BOOTSTRAP

How to run and verify the async backbone end-to-end before any feature consumes it. Assumes 001 + 002 are
in place (shared Redis provider, Prisma 7 client, test-DB harness).

## Prerequisites

- Node.js 24 LTS, `pnpm`.
- Postgres reachable (local Postgres.app or the 002 test-DB harness). See `[[local-postgres-db-tests]]`.
- Redis only needed for the BullMQ queue path (otherwise optional — the outbox relay needs only Postgres).

## 1. Build the package

```bash
pnpm --filter @repo/jobs build      # ESM source -> CJS dist (apps/api requires it)
pnpm --filter @repo/jobs typecheck
```

## 2. Run the worker (outbox relay)

```bash
# worker mode = the transactional-outbox relay (default)
pnpm --filter @repo/worker start
# logs: [worker:worker] starting / outbox relay running every 1000ms

# other §23 modes log "wired by the owning feature" until a later feature claims them
WORKER_MODE=scheduler pnpm --filter @repo/worker start
```

Tunables: `WORKER_MODE` (worker | scheduler | webhook-consumer | search-indexer | analytics-ingestion),
`OUTBOX_RELAY_INTERVAL_MS` (default 1000).

## 3. Emit an event through the outbox (in a transaction)

From a use case, append inside the same Prisma transaction as the state change:

```ts
import { appendToOutbox } from '@repo/jobs';
await db.$transaction(async (tx) => {
  // ...write business state on tx...
  await appendToOutbox(tx, domainEvent, {
    aggregateType: 'Course', aggregateId: course.id, tenantId, correlationId,
  });
});
```

The running worker's `OutboxDispatcher.tick` then claims the row (`FOR UPDATE SKIP LOCKED`), dispatches
its envelope to the registered single-owner subscriber, and marks it `processed`.

## 4. Verify retry → backoff → DLQ

Register a handler that throws; the dispatcher calls `markFailed`, which reschedules via `available_at`
with exponential backoff and, after `DEFAULT_BACKOFF.maxAttempts` (5), flips the row to `status='dead'`
(the DLQ) with `last_error` retained — never silently dropped, never auto-purged.

## 5. Verify effectively-once

```ts
import { runOnce } from '@repo/jobs';
const a = await runOnce('msg-1', 'my-handler', doWork); // { ran: true }
const b = await runOnce('msg-1', 'my-handler', doWork); // { ran: false } — deduped
```

A failed `fn` rolls back the dedup row so the message retries (at-least-once → exactly-once-effect).

## 6. Run the tests / gate

```bash
pnpm --filter @repo/jobs test                 # unit (backoff, envelope, scheduler)
pnpm --filter @repo/jobs test:integration     # SKIP-LOCKED picker, outbox round-trip, runOnce (local Postgres)
pnpm gate                                      # full repo gate: typecheck lint build + unit + integration + invariants
```

Expected: integration 7/7, invariants 4/4 green locally. BullMQ round-trip + DLQ-routing tests run in CI
(Redis service) only.
