# Contract: Operational Health / Readiness Signals

Operational signals the async backbone exposes for monitoring + readiness, surfaced via the 001 health
module. **(inferred: the signals are defined by the machinery's state; live wiring into the health module
is a documented 001 follow-up — this slice ships the underlying state, not the dashboards.)**

## Signals

| Signal | Source | Healthy when |
|---|---|---|
| Oldest-unprocessed-outbox-row age | `min(occurred_at)` over `outbox_event` where `status IN (pending, processing)` | within the dispatch SLO (p95 < 2 s nominal) |
| Outbox DLQ size | count of `outbox_event` where `status='dead'` | trends to 0; alert on growth |
| Queue depth / lag | BullMQ waiting + delayed counts per queue (`lumen:q` namespace) | within capacity |
| Queue DLQ size | BullMQ failed-set count per queue (`removeOnFail:false`) | trends to 0; alert on growth |
| Retry counts | `outbox_event.attempts` distribution / BullMQ attemptsMade | low |
| Missed ticks | `isTickMissed(expectedAt, now, tolerance)` vs `scheduler_run` | none beyond tolerance |

## Alerting (Art. XIII)
- Sentry on retry-exhaustion (a row/job reaching the DLQ) and missed-tick alarms.
- Pino logs carry `correlation_id` + job/attempt; OpenTelemetry spans link enqueue → dequeue → handler.

## SLOs (documented)
- Outbox dispatch end-to-end p95 < 2 s under nominal load.
- Scheduler tick jitter < 1 s.
- Zero double-claim under 50 concurrent worker loops (enforced by the SKIP-LOCKED picker).
