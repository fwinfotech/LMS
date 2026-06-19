# Contracts: Operator Recovery Console — REST routes

**Feature ID:** `053-operator-recovery-console`

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), derive the
organization and actor from the authenticated principal, and are additionally gated by the
`RecoveryOperatorGuard` (`PolicyService.canOperateRecovery`) — an org_admin without the operator grant is
refused with `403` and shown no recovery data (FR-014). OpenAPI tag: `operator-recovery`. All
non-idempotent POSTs require an `Idempotency-Key` header (Art. X). Every action writes a redacted
`AuditRecord` (FR-011). `@repo/api-client` is regenerated from these routes.

Standard typed errors across the surface:
- `401 Unauthorized` — missing/invalid token.
- `403 Forbidden` — caller lacks the platform-operator grant (`RecoveryForbiddenError`), or a cross-tenant
  reference (FR-012).
- `404 Not Found` — the parked entry / delivery / request / hold is not in the caller's tenant.
- `409 Conflict` — invalid state (e.g. replay of an already-resolved/unresolvable entry; release of a hold
  that is not active) (`InvalidRecoveryStateError`).
- `422 Unprocessable Entity` — validation, including a bulk action over `RECOVERY_BULK_MAX` (FR-016).

---

## P1 — Dead-letter (events & jobs) replay

### List parked entries
```
GET /v1/operator-recovery/dead-letter?cursor=&limit=&resolved=false
```
Returns the tenant's `DeadLetterEntry` page (`OutboxEvent` rows `status='dead'`) — type, originating
reference, attempts, last error, parked-since (FR-001). `resolved=true` includes entries marked
unresolvable/dismissed. Paged/filtered/sorted per Art. X.
- **Success:** `200 OK` — `{ items: DeadLetterEntry[], nextCursor: string|null }`.

### Replay one entry
```
POST /v1/operator-recovery/dead-letter/{id}/replay
Idempotency-Key: <uuid>
```
Resets the parked event to `pending`/due-now so the dispatcher redelivers it to its single-owner
subscriber; effectively-once via `runOnce` (FR-002/003). On success the entry leaves the parked list.
- **Success:** `202 Accepted` — `{ id, outcome: 'requeued' }`.
- **Errors:** `409` if already resolved/unresolvable; `404` if the originating aggregate is gone — see
  `mark-unresolvable` (the replay refuses with `reasonCode: 'origin_missing'` and the entry is marked
  unresolvable, FR-013).

### Bulk replay
```
POST /v1/operator-recovery/dead-letter/replay
Idempotency-Key: <uuid>
Body: { ids: string[] }   // length <= RECOVERY_BULK_MAX (default 100)
```
Requeues each id up to the safety ceiling; returns a per-item outcome (FR-004, SC-008).
- **Success:** `200 OK` — `{ results: BulkOutcome[] }` where each is
  `{ id, outcome: 'requeued'|'refused'|'failed', reasonCode? }`.
- **Errors:** `422` if `ids.length > RECOVERY_BULK_MAX`.

### Mark unresolvable / dismiss
```
POST /v1/operator-recovery/dead-letter/{id}/resolve
Idempotency-Key: <uuid>
Body: { resolution: 'unresolvable'|'dismissed', reasonCode: string }
```
Records the terminal resolution; the entry leaves the active queue but is retained and stays inspectable
(FR-013/015).
- **Success:** `200 OK` — `{ id, resolution, reasonCode }`.

---

## P2 — Webhook re-send

### List parked deliveries (per destination)
```
GET /v1/operator-recovery/webhooks/deliveries?endpointId=&cursor=&limit=
```
Returns `ParkedDelivery` rows (`WebhookDelivery` `status='dead'`) for the tenant, optionally scoped to one
destination — event reference, attempts, last error (FR-005). Payload/signature are **not** returned.
- **Success:** `200 OK` — `{ items: ParkedDelivery[], nextCursor }`.

### Re-send one delivery
```
POST /v1/operator-recovery/webhooks/deliveries/{id}/resend
Idempotency-Key: <uuid>
```
Re-queues the parked delivery carrying its original signed payload and stable event reference; the drain
(`deliverDue`) sends it, paced per destination (FR-006/007). On success it leaves the parked list.
- **Success:** `202 Accepted` — `{ id, outcome: 'resent' }`.

### Bulk re-send
```
POST /v1/operator-recovery/webhooks/deliveries/resend
Idempotency-Key: <uuid>
Body: { ids: string[] }   // length <= RECOVERY_BULK_MAX
```
Re-queues each, paced at `RECOVERY_RESEND_RATE` per destination (default 5/s), never overwhelming a
partner (FR-007, SC-003); per-item outcomes returned.
- **Success:** `200 OK` — `{ results: BulkOutcome[] }`.
- **Errors:** `422` over ceiling.

---

## P3 — Recoverable requests & legal hold

### List recoverable requests
```
GET /v1/operator-recovery/requests?kind=export|erasure&state=&cursor=&limit=
```
Returns `RecoverableRequest` rows for the tenant with mapped state
(`in_progress|complete|held|set_aside`) (FR-008).
- **Success:** `200 OK` — `{ items: RecoverableRequest[], nextCursor }`.

### Retry a set-aside request
```
POST /v1/operator-recovery/requests/{id}/retry
Idempotency-Key: <uuid>
```
Resumes the idempotent `ExportFulfiller`/`ErasureExecutor`; completes exactly once — no second copy, no
partial re-erase (FR-009, SC-004).
- **Success:** `200 OK` — `{ id, state }` (updated).
- **Errors:** `409` if the request is not in a retryable state (e.g. already `complete` or `held`).

### Place a legal hold
```
POST /v1/operator-recovery/legal-holds
Idempotency-Key: <uuid>
Body: { subjectId: string, reasonCode: string }
```
Places a hold; thereafter any erasure of the subject is refused/suspended (`held`) rather than carried out
(FR-010, SC-005).
- **Success:** `201 Created` — `{ id, subjectId, reasonCode, placedAt }`.
- **Errors:** `409` if an active hold already exists for the subject.

### Release a legal hold
```
POST /v1/operator-recovery/legal-holds/{id}/release
Idempotency-Key: <uuid>
Body: { reasonCode?: string }
```
Releases the hold; any erasure it was suspending proceeds to completion on the next executor run, with no
re-request (FR-010, SC-005).
- **Success:** `200 OK` — `{ id, releasedAt }`.
- **Errors:** `409` if the hold is not active.

### List legal holds
```
GET /v1/operator-recovery/legal-holds?active=true&cursor=&limit=
```
- **Success:** `200 OK` — `{ items: LegalHold[], nextCursor }`.

---

## Operator-grant administration (super_admin / org_owner)

Granting the operator authority itself is **not** an operator action — it is gated to `super_admin` /
`org_owner` (`canManageMembers`), so the authority can be bootstrapped (FR-014).

```
POST   /v1/operator-recovery/operators        Idempotency-Key  Body: { accountId }   → 201 { id, accountId }
DELETE /v1/operator-recovery/operators/{id}                                          → 200 { id, revoked: true }
GET    /v1/operator-recovery/operators?active=true                                   → 200 { items: [...] }
```
- **Errors:** `403` if the caller cannot manage members; `409` if a live grant already exists.

---

## Internal contracts (non-HTTP)

- **`PolicyService.canOperateRecovery(actor: Principal): boolean`** — the fail-closed authority decision
  (super_admin, or a non-revoked `PlatformOperatorGrant`). Consulted by `RecoveryOperatorGuard` and by the
  use cases (Art. V, decision in the application layer).
- **`LegalHoldPort` / `ErasureExecutor` integration** — `ErasureExecutor.execute` gains a first step
  `legalHolds.hasActiveHold(tenantId, subjectId)`; an active hold sets the request to `held` and returns
  without destroying the crypto-shred key. This is the single gate that makes *every* erasure path
  (operator- or subject-initiated) honor the hold (FR-010).
- **Replay path** — `OperatorRecoveryService.replay` calls `OutboxRepository`-equivalent reset
  (`status='pending'`, `availableAt=now()`, attempts preserved) inside a tx; redelivery is the existing
  `OutboxDispatcher.tick` guarded by `runOnce` (no new dispatch path; research D2/D3).
- **Re-send path** — `OperatorRecoveryService.resend` resets the `WebhookDelivery` to
  `status='pending'`, `nextAttemptAt=now()` (offset by the per-destination `ResendPace`), preserving
  `payload` + `signature`; the existing `IntegrationsService.deliverDue` drains it (research D8).
- **Config** — `RECOVERY_BULK_MAX` (default 100), `RECOVERY_RESEND_RATE` (default 5/s) — operator-tunable,
  never absent (FR-016).
- **Audit actions** — `recovery.replayed`, `recovery.resent`, `recovery.request_retried`,
  `recovery.hold_placed`, `recovery.hold_released`, `recovery.marked_unresolvable`,
  `recovery.operator_granted`, `recovery.operator_revoked` — each `AuditRecordPort.record(...)` with
  ids/counts only, no PII/secret (FR-011, SC-006).

## Deferred (not in this release)

- A cross-tenant platform-super-operator view spanning all orgs (every view is single-tenant; FR-012).
- A `LegalHoldPlaced/Released` outbox event (no consumer today; research D-events note).
- Enqueuing export/erasure retry onto a worker step instead of inline resume (the executors are already
  idempotent; the inline-fulfilment follow-up is 037's). *(inferred)*
- An operator-attention alarm when parked counts/age cross an SLO threshold (observability follow-up).
