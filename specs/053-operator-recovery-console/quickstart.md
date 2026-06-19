# Quickstart: Operator Recovery Console

**Feature ID:** `053-operator-recovery-console`

Demonstrates the slice end-to-end: grant the operator authority, list and replay parked work
(idempotently), re-send a parked webhook delivery unchanged, retry a set-aside request exactly once,
place/release a legal hold, mark a missing-origin entry unresolvable, and prove the fail-closed and
tenant-isolation refusals.

## Prerequisites
- A running `apps/api` (+ `apps/worker` for the dispatch/drain loops) against local Postgres and Redis
  (see the run-full-stack-locally memory).
- Seeded data with: an org admin **without** an operator grant, a `super_admin` (or `org_owner`) to grant
  operator authority, and at least one parked `OutboxEvent` (`status='dead'`), one parked
  `WebhookDelivery` (`status='dead'`), and one set-aside `ErasureRequest`/`DataExportRequest`
  (`status='failed'`). These arise naturally from 003/028/037 when a subscriber/endpoint/executor
  exhausts retries; the integration suite seeds them directly.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- operator-recovery
# or run the whole gate (includes the new invariant suites)
pnpm gate
```
The integration suite (`apps/api/src/modules/operator-recovery/operator-recovery.integration.test.ts`)
and the invariant suite (`operator-recovery.invariant.test.ts`) run against `TEST_DATABASE_URL` and are
skipped when no test DB is configured.

## Demo over HTTP
Authenticate and set `Authorization` as usual; send an `Idempotency-Key` on every POST.

1. As `super_admin`/`org_owner`, grant operator authority to an account:
   ```
   POST /v1/operator-recovery/operators   { "accountId": "<acct>" }   → 201 { id, accountId }
   ```
2. As that operator, list parked dead-letter entries:
   ```
   GET /v1/operator-recovery/dead-letter   → 200 { items:[{ id, type, aggregateRef, attempts, lastError, parkedSince }], nextCursor }
   ```
3. Replay one entry — it re-enters dispatch and leaves the parked list on success:
   ```
   POST /v1/operator-recovery/dead-letter/{id}/replay   → 202 { id, outcome:"requeued" }
   ```
4. Replay the **same** entry again (or one a late retry already processed) — effectively-once, the effect
   does not happen twice (deduped by `runOnce`/`ProcessedMessage`):
   ```
   POST /v1/operator-recovery/dead-letter/{id}/replay   → 409 (already resolved) or no-op redelivery; effect count stays 1
   ```
5. Bulk replay up to the ceiling, with per-item outcomes:
   ```
   POST /v1/operator-recovery/dead-letter/replay   { "ids": ["a","b","c"] }
   → 200 { results:[{ id:"a", outcome:"requeued" }, { id:"b", outcome:"refused", reasonCode:"origin_missing" }, ...] }
   ```
6. List and re-send a parked webhook delivery — original signed payload + event reference, paced:
   ```
   GET  /v1/operator-recovery/webhooks/deliveries?endpointId=<ep>   → 200 { items:[{ id, eventType, attempts, lastError, parkedSince }] }
   POST /v1/operator-recovery/webhooks/deliveries/{id}/resend       → 202 { id, outcome:"resent" }
   ```
   The drained delivery carries the **same** `payload` and `x-lumen-signature` as the original (the
   partner can recognise and discard a duplicate).
7. Retry a set-aside (export/erasure) request — resumes the idempotent executor, completes exactly once:
   ```
   GET  /v1/operator-recovery/requests?kind=erasure&state=set_aside   → 200 { items:[{ id, subjectId, state:"set_aside" }] }
   POST /v1/operator-recovery/requests/{id}/retry                     → 200 { id, state:"complete" }   # no second copy, no partial re-erase
   ```
8. Place a legal hold, then attempt the subject's erasure — it is refused/suspended (`held`):
   ```
   POST /v1/operator-recovery/legal-holds   { "subjectId":"<s>", "reasonCode":"litigation" }   → 201 { id, subjectId, placedAt }
   # a subsequent erasure for <s> leaves the request state "held"; the crypto-shred key is NOT destroyed
   ```
9. Release the hold — the suspended erasure completes on the next executor run, no re-request:
   ```
   POST /v1/operator-recovery/legal-holds/{id}/release   → 200 { id, releasedAt }
   # the held erasure transitions held → completed automatically
   ```
10. Mark a missing-origin entry unresolvable — retained, not discarded, and audited:
    ```
    POST /v1/operator-recovery/dead-letter/{id}/resolve   { "resolution":"unresolvable", "reasonCode":"origin_missing" }
    → 200 { id, resolution:"unresolvable", reasonCode:"origin_missing" }
    # leaves the active list; still visible with ?resolved=true
    ```

## Negative paths
- An org_admin **without** the operator grant calls any recovery route → `403`
  (`RecoveryForbiddenError`) and sees no recovery data (fail-closed, FR-014).
- An operator references another organization's entry/delivery/request/hold → `404`/`403`; no cross-tenant
  read or write succeeds (FR-012, SC-007).
- A bulk replay/re-send with `ids.length > RECOVERY_BULK_MAX` (100) → `422` before any work runs (FR-016).
- Re-send never alters the payload or signature (assert byte-equality in the integration test, SC-003).
- Releasing a hold that is not active, or retrying a `complete`/`held` request → `409`
  (`InvalidRecoveryStateError`).

## Cross-module checks
- After step 3, the replayed event reaches its original single-owner subscriber via `OutboxDispatcher.tick`
  (same path 003 runs) — no side-channel.
- After step 8, the legal-hold gate lives in `ErasureExecutor.execute`, so **any** erasure path — including
  the subject-initiated `DataRightsService.requestErasure` — honors the hold, not just the console.
- Every action in steps 3–10 writes an attributed, redacted `AuditRecord` (`recovery.*`); run
  `GET /v1/audit?resource=recovery` and `GET /v1/audit/verify` to confirm the entries are present and the
  chain still verifies (no PII/secret in metadata, SC-006).
