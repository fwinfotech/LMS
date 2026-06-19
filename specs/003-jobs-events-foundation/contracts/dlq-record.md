# Contract: Dead-Letter (DLQ) Record

Source: `packages/jobs/src/outbox.ts` (`OutboxRepository.markFailed`) + `backoff.ts` +
`packages/jobs/src/queue.ts`. Retry exhaustion never silently drops work (Art. VII).

## Outbox DLQ (Postgres)

When a row's handler keeps failing, `markFailed(id, attempts, error, policy)`:
- **While `shouldRetry(attempts, policy)`** (`attempts < maxAttempts`): set `status='pending'`, bump
  `attempts`, store `last_error` (truncated to 1000 chars), set
  `available_at = now + backoffDelayMs(attempts)` (exponential, capped at `maxDelayMs`).
- **At exhaustion** (`attempts >= maxAttempts`, default 5): set `status='dead'`, keep `attempts` +
  `last_error`. This is the DLQ.

Dead row shape (the relevant `outbox_event` columns):

```
status      = 'dead'
attempts    = <final attempt count, >= maxAttempts>
last_error  = <last failure message, <= 1000 chars>
available_at, occurred_at, payload, envelope_* = unchanged
```

- Dead rows are **never auto-purged** — they require operator action / replay.
- Backoff policy (`DEFAULT_BACKOFF`): `maxAttempts=5`, `baseDelayMs=1000`, `maxDelayMs=60000`.

## BullMQ DLQ (Redis)
- Queues set `removeOnFail: false`, so failed jobs are retained in BullMQ's failed set as the DLQ and
  are never auto-purged. Completed jobs are removed (`removeOnComplete: true`).
- Per-job `attempts` + exponential backoff mirror the outbox policy.

## Invariants
- A row/job that exhausts its retry budget lands in the DLQ — never dropped, never silently lost.
- DLQ contents are never auto-purged.
- Covered by `outbox.integration.test.ts` (retry → terminal `status='dead'`).
