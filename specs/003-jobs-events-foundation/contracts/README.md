# Contracts: Jobs & Events Foundation

**Feature ID:** `003-jobs-events-foundation` · BOOTSTRAP

This slice ships **no public REST routes**. Instead it freezes the *internal* contracts that every later
feature binds to. These are contract-tested so the shapes stay stable.

- [`event-envelope.md`](./event-envelope.md) — the versioned domain-event envelope (`@repo/jobs/envelope.ts`).
- [`job-payload.md`](./job-payload.md) — per-queue job-payload + queue conventions (`@repo/jobs/queue.ts`, `ports.ts`).
- [`dlq-record.md`](./dlq-record.md) — the dead-letter record shape (outbox `status='dead'` + BullMQ failed-state).
- [`health-signals.md`](./health-signals.md) — operational health/readiness signals exposed via the 001 health module.

All four are grounded in real code; signal surfacing that is not yet wired is marked **(inferred)**.
