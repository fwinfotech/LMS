# Research: Operator Recovery Console

**Feature ID:** `053-operator-recovery-console`

Brief record of the key decisions made building the slice, and the alternatives weighed. This slice
adds operator *actions* over machinery and requests that already exist (003 outbox DLQ, 028 webhook
dead-letter, 026/037 export/erasure); the only net-new domain is the recovery actions, the
platform-operator authority, and the legal hold. Several entries note where the implementation
deliberately narrowed the source prompt's scope.

## Decisions

### D1 — Recovery is a thin orchestration module over existing stores; no new parked-work tables
The dead-letter event holding (`OutboxEvent`, `status='dead'` + `lastError`/`attempts`), the parked
webhook deliveries (`WebhookDelivery`, `status='dead'`), and the set-aside requests
(`DataExportRequest`/`ErasureRequest`, `status='failed'`) all already persist with the fields the
console needs. **Chosen:** a new `modules/operator-recovery` whose service reads those rows (filtered by
`tenant_id`) and drives the existing replay/resend/retry paths — it owns no parked-work tables of its
own. **Alternative:** a unified `recovery_item` mirror table copied from each source. **Why:** a mirror
would duplicate the source of truth, drift on every status change, and need its own sync job; reading
the originating tables keeps the console always-consistent with what the async machinery actually
parked (FR-001/005/008, SC-001). The console adds only two net-new tables — the platform-operator grant
and the legal hold — plus a small marker for the unresolvable terminal state (D7).

### D2 — Replay re-enters normal processing via the outbox, not a side-channel
**Chosen:** replaying a parked `OutboxEvent` resets the row to `status='pending'`, zeroes/parks the
backoff (`available_at = now()`), and lets the existing `OutboxDispatcher.tick` claim and redeliver it
to its single-owner subscriber — the same path 003 already runs. **Alternative:** the console invokes
the subscriber handler directly. **Why:** going back through the outbox preserves the single-owner
delivery contract (Art. XIV), the SKIP-LOCKED claim, and the retry/DLQ ladder; a direct call would
re-implement dispatch and bypass `markProcessed`/`markFailed`. A replayed row whose redelivery fails
again simply re-parks, exactly as a first delivery would.

### D3 — Effectively-once replay via the 003 `runOnce` / `ProcessedMessage` dedup
**Chosen:** redelivery of a replayed event is guarded by the existing `runOnce(messageId, handler, fn)`
keyed on the outbox row id + handler, so a subscriber that already processed the event short-circuits
(`ran=false`) and its effect does not happen a second time (FR-003, SC-002). **Alternative:** trust the
operator not to double-replay, or add a replay-specific dedup table. **Why:** the platform already turns
at-least-once into effectively-once with `ProcessedMessage`; reusing it means accidental double replay,
or replay of a row a late retry already processed, is a no-op at the effect level with no new
machinery. Webhook re-send reuses the receiver-side dedup: the original signed payload + stable event
reference let the partner recognise and discard a duplicate (FR-006, SC-003) — the console never mutates
the payload or signature.

### D4 — Legal hold is a net-new per-subject marker the erasure executor consults
037 named the legal-hold concept (blocks erasure) but no model or check exists in code today
(`grep -r legalHold` is empty). **Chosen:** add a `LegalHold` table keyed `(tenantId, subjectId)` with
a `releasedAt`; `ErasureExecutor.execute` gains a first-step check — an active hold makes the executor
**refuse/suspend** (it leaves the request in a `held` state and does not destroy the crypto-shred key),
and releasing the hold lets the next executor run complete it without the subject re-requesting
(FR-010, SC-005). **Alternative:** a boolean column on the account, or enforcing the hold only in the
console. **Why:** a dedicated, placed/released, audited marker keeps the block close to the erasure
primitive (`destroyKey`) so *any* erasure path is gated — not just operator-triggered ones — which is
the fail-closed guarantee the invariant suite proves. Enforcing only in the console would leave the
subject-initiated `DataRightsService.requestErasure` path able to erase a held subject.

### D5 — Set-aside requests get an explicit `failed`→retry surface; status vocabulary extended for `held`
The export/erasure rows already carry `pending|processing|completed|failed`; 037's "dead-letter path for
operator attention" maps to `failed`. **Chosen:** the console surfaces `failed` requests as
"set aside for operator attention" and retries them through the **existing idempotent**
`ExportFulfiller.fulfill` / `ErasureExecutor.execute` (which `DataRightsService` already calls on
resume), and the status vocabulary gains `held` for an erasure suspended by a legal hold (D4).
**Alternative:** a brand-new `set_aside` status and a parallel retry path. **Why:** `failed` already *is*
the set-aside state, and the executors are already idempotent and resume-safe — retry resumes safely and
completes exactly once (FR-009, SC-004, exactly the "never a second copy / never partial re-erase"
guarantee). Only `held` is genuinely new because the suspend state did not exist before D4.

### D6 — A dedicated platform-operator authority, modelled as an explicit per-account grant
The role ladder (`super_admin > org_owner > org_admin > instructor > learner`) has no operator tier, and
the spec (Clarification Q2, FR-014) requires an authority **distinct from and narrower than** org admin,
granted explicitly and denied to everyone else. **Chosen:** a `PlatformOperatorGrant` table
(`tenantId`, `accountId`, `grantedBy`, `revokedAt`) plus a `canOperateRecovery(actor)` decision added to
`PolicyService` that returns true only for a non-revoked grant (super_admin may also operate). A
`RecoveryOperatorGuard` mirrors it. **Alternative:** add an `operator` role to the ladder, or reuse
`canManageMembers`. **Why:** the ladder is rank-ordered (org_admin already outranks instructor), so a new
rank would either sit above or below org_admin and leak by rank comparison; recovery is an *orthogonal*
capability, not a higher rank, so an explicit grant (ABAC-style, Art. V) models "narrower than admin,
separately granted" exactly and fails closed by default (SC-007 cross-tenant + denied-to-non-grantees).

### D7 — Unresolvable is a terminal, retained marker — never a silent discard
Per Clarification Q1 / FR-013, replaying an entry whose originating aggregate no longer exists is
**refused** with a machine-readable reason, then **marked unresolvable** so it leaves the active replay
queue but is retained. **Chosen:** add a nullable `unresolvableReason` + `unresolvableAt` to the source
parked row (or a tiny `recovery_resolution` side-record where the source table is owned elsewhere), set
under the operator's action and audited; the active list filters out `unresolvableAt IS NOT NULL` but a
"show resolved" filter still surfaces it. **Alternative:** delete the row, or move it to a graveyard
table. **Why:** fail-closed — parked work is never dropped without an attributed operator decision
(SC-001); the captured reason stays inspectable and the audit record is the tamper-evident proof. A
delete would violate FR-015 (never silently purged) and the never-auto-purge contract 003 established.

### D8 — Bulk actions are capped and paced in the application layer, operator-tunable via config
Per Clarification Q4 / FR-016: a configurable safety ceiling (default 100) on any single bulk replay or
re-send, and per-destination pacing of webhook re-sends (default 5/s). **Chosen:** the ceiling is a
config value (`RECOVERY_BULK_MAX`, default 100) enforced in the use case before any work begins (a
request over the ceiling is a 422); pacing is a per-endpoint token interval (`RECOVERY_RESEND_RATE`,
default 5/s) applied as the console enqueues re-sends so the existing `deliverDue` drain is fed without
bursting a partner. Each bulk action returns a **per-item outcome array** (requeued | refused | failed),
never an opaque pass/fail (SC-008). **Alternative:** a global rate limiter, or no ceiling.
**Why:** a per-destination interval protects each partner independently (a slow partner does not stall a
healthy one), and an application-layer ceiling is deterministic and testable; the values are tunable but
never absent (FR-016).

### D9 — Every recovery action writes an attributed, redacted `AuditRecord`
**Chosen:** replay, re-send, retry, hold-place, hold-release, and mark-unresolvable each call the
existing `AuditRecordPort.record({ action, actorId, tenantId, resource, resourceId, metadata })` with a
distinct action code (`recovery.replayed`, `recovery.resent`, `recovery.request_retried`,
`recovery.hold_placed`, `recovery.hold_released`, `recovery.marked_unresolvable`) and **no PII or secret
values** in `metadata` (FR-011, SC-006). **Alternative:** a separate recovery-action log. **Why:** the
append-only, hash-chained `auditLog` (025, `verifyAuditChain`) is exactly the tamper-evident history the
spec calls for; reusing it gets chain verification and the redaction discipline (the audit read already
omits `payload`) for free. Metadata carries only ids and counts, never the parked payload or webhook
signature.

### D10 — Admin SPA surface extends 031's read-only Integrations/Retention areas with actions
**Chosen:** a new role-gated "Recovery" area in `apps/admin` (visible only to operator-grant holders)
with four panels — Dead-letter (events + jobs), Webhook re-send (per destination), Requests
(export/erasure), Legal holds — over `@repo/api-client` with TanStack Query owning server state.
**Alternative:** bolt actions onto the existing read-only Integrations view. **Why:** 031 explicitly
ships Integrations/Retention as **read-only with no recovery actions**; a dedicated, separately-gated
area keeps the dangerous actions behind the operator grant and out of the ordinary org-admin console,
matching the fail-closed access model (D6).

## Open follow-ups (carried, not blocking)
- Move export/erasure fulfilment fully off the request path onto a BullMQ/worker step (the executors are
  already idempotent; `DataRightsService` notes the inline-fulfilment follow-up). The console's retry
  would then enqueue rather than run inline (D5).
- A scheduled "operator attention" alarm/notification when parked counts exceed a threshold or an item
  ages past an SLO (the items are never auto-purged, D7/FR-015, but a nudge is useful) — surfaced via
  the 013 observability signals, not built here.
- Real DigiLocker/CRS-style replay nuances and a partner-facing replay receipt are out of scope; re-send
  reuses the original signed payload only (D3).
- A cross-tenant "platform super-operator" view spanning all orgs is deferred; every recovery view is
  single-tenant (FR-012, SC-007). super_admin operates per-tenant like any operator grant.
