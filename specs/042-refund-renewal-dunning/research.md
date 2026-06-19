# Research: Refunds, Renewals & Dunning

**Feature ID:** `042-refund-renewal-dunning`

Brief record of the key decisions made building the slice, and the alternatives weighed. Several entries
note where the implementation deliberately narrowed the source prompt's scope, and where it consumes a
sibling feature's port rather than re-implementing its logic.

## Decisions

### D1 — Refund exactly-once via a `(tenantId, refundIntentKey)` unique constraint
A refund must take effect at most once per refund intent (FR-004, SC-001). **Chosen:** a `Refund` row with
a unique `@@unique([tenantId, refundIntentKey])`; `RefundService.refund` attempts the `create` and, on the
Prisma `P2002` unique violation, loads and returns the existing refund flagged `duplicate=true` — never
issuing a second refund or credit note. **Alternative:** a Redis `Idempotency-Key` interceptor that dedups
at the HTTP edge. **Why:** this mirrors 029's already-proven exactly-once settlement on
`(tenantId, idempotencyKey)` — the unique constraint is the durable system of record for money and survives
process restarts, whereas a Redis window can expire and is not the source of truth. The `Idempotency-Key`
header is still required on the POST (Art. X) and maps to the `refundIntentKey`.

### D2 — Cumulative-refunded clamp enforced in the domain, not only by the caller
The cumulative refunded amount must never exceed the original charge (FR-001, SC-001). **Chosen:** before
writing a `Refund`, `RefundService` sums prior succeeded refunds for the payment and rejects with a
`ConflictError` (→ 409) if `priorRefunded + requested > originalCharge`; full vs partial is derived
(`requested == remaining` → full). **Alternative:** a DB `CHECK` on a running total column. **Why:** the
business rule lives in the domain (Art. II) where it is covered by the invariant gate; a column `CHECK`
cannot express "sum across sibling rows" without a trigger, and the sum-and-compare is race-safe inside the
same transaction that inserts the refund. The clamp is the partial-refund analogue of 029's amount-integrity.

### D3 — Renewal reuses 029's settlement rail; at-most-once extend per period
A subscription must renew on time and be billed/extended at most once per period (FR-005, SC-003).
**Chosen:** `RenewalService.sweepDue` claims subscriptions whose `currentPeriodEnd` is within the renewal
lead window via `FOR UPDATE SKIP LOCKED`, raises a `kind='renewal'` invoice, and settles it through 029's
`BillingService.pay` with an idempotency key derived from `(subscriptionId, periodIndex)`; the period
extension is guarded by checking the new period was not already applied. The whole per-subscription effect
runs inside `runOnce(\`renew:${subscriptionId}:${periodIndex}\`, 'billing.renewal', …)`. **Alternative:** a
brand-new charge path independent of 029. **Why:** reusing `pay` keeps the renewal money path identical to
first-purchase exactly-once and avoids forking settlement; the `(subscriptionId, periodIndex)` key makes a
re-run or redelivered tick a no-op (FR-011). No live PSP auto-charge SDK is wired — 029 ships none — so the
actual charge is confirmed via the 028 inbound webhook, exactly as a first purchase. (inferred)

### D4 — Bounded dunning as a per-subscription state machine with a `BillingConfig`-driven schedule
A failed subscription payment must move to past-due, keep access through a grace window, retry a bounded
number of times, and cancel + revoke only on exhaustion (FR-006/008, SC-004). **Chosen:** a
`SubscriptionDunning` row (`status: dunning → recovered | exhausted`) created on first failure with
`firstFailedAt`, `graceEndsAt = firstFailedAt + graceDays`, and `nextRetryAt` derived from
`retryDaysOffsets`; `DunningService.runRetry` re-settles via 029's `pay` and, on success, transitions
`recovered`, returns the subscription to `active`, and stops all further retries/messages; on the final
offset with no recovery, `exhaust` cancels the subscription and revokes entitlement at `graceEndsAt`.
Schedule and grace come from per-org `BillingConfig` (defaults 7-day grace, retries day 1/3/5, day-7 cancel).
**Alternative:** schedule purely in BullMQ delayed jobs with no DB row. **Why:** a DB state machine is the
audit-able source of truth that survives queue loss and makes "recover stops everything" and "cancel only
after exhaustion" testable invariants; BullMQ carries the *trigger* (delayed retry ticks) but not the
*decision*. Each retry tick is wrapped in `runOnce` keyed on `(subscriptionId, attemptIndex)` for redelivery
safety.

### D5 — Credit note consumed via 038's `CreditNotePort`, not re-implemented
Every refund must produce a GST credit note in a per-org gap-free `CRN` series reversing the original bill's
tax proportionally (FR-003). **Chosen:** `RefundService` calls a `CreditNotePort.issueForRefund(refund)` that
038 owns; 042 binds 038's adapter when present and a `NoopCreditNoteAdapter` (records a placeholder
`creditNoteRef`) until 038 merges. **Alternative:** compute GST and number the credit-note series inside 042.
**Why:** 038 owns the tax regime, the org `TaxProfile`/place-of-supply resolution, the FY-bounded `CRN`
series, and the inclusive-price tax back-computation; duplicating that here would fork tax logic and risk two
divergent numbering series. The port keeps the dependency inverted (Art. XII) and tax-regime-agnostic in
042's domain. (inferred on the default-adapter fallback)

### D6 — Entitlement revoke consumed via 039's revoke path, not a direct write
A full refund of a one-course purchase, a cancellation, and an exhausted dunning cycle must revoke access
through the single guarded entitlement decision point (FR-002/014, Assumptions 035/039). **Chosen:**
`RefundService`/`CancellationService`/`DunningService` call a `RevokeEntitlementPort.revokeForResource` /
`revokeForSubscription` that 039 owns (explicit `EntitlementGrant` lifecycle); 042 binds 039's adapter when
present and otherwise delegates to 029 (void the paid course invoice / cancel the subscription so 029's
*derived* entitlement check denies). **Alternative:** 042 writes entitlement state directly. **Why:** there
is exactly one entitlement decision point (035 guards, 029/039 fill); 042 must not introduce a second.
Revoke scope follows 039's clarification — a partial refund that does not end the purchase leaves access
intact; a full refund revokes only the refunded resource(s). (inferred on the default-adapter fallback)

### D7 — Proration is the whole-calendar-day fraction in the org timezone
Mid-period cancellation with a refund must compute the unused portion by one stated, reproducible rule
(FR-010, SC-005). **Chosen:** `proration = periodCharge × (unusedFullDays ÷ totalDaysInPeriod)`, day-counts
taken in the org timezone with the cancel day counted as consumed (the only configurable parameter, via
`BillingConfig.cancelDayConsumed`), rounded to the currency's minor unit and clamped to ≤ `periodCharge`.
**Alternative:** second-precision proration or a working-day calendar. **Why:** a whole-day rule is
deterministic, audit-defensible, and matches the spec's single stated rule; second-precision is fragile
across DST/clock skew and a holiday calendar has no consumer. The result feeds a partial refund (D1/D2) and a
matching credit note (D5).

### D8 — Default port adapters so 042 is buildable independent of 038/039 merge order
**Chosen:** 042 ships `CreditNoteAdapter`/`EntitlementRevokeAdapter` bindings that prefer the real 038/039
implementations when their providers are registered and fall back to a `NoopCreditNoteAdapter` and a
029-delegating revoke otherwise — registered at `onModuleInit` like 029 registers its entitlement resolver.
**Alternative:** make 042 hard-depend on 038/039 being merged first. **Why:** Art. XXI delivers one slice per
branch and `main` must stay releasable; the port-with-default pattern (already used by 029's
`EntitlementRegistry`) lets 042 gate-green on its own and light up the real credit-note/revoke behaviour the
moment 038/039 land, with no change to 042's use cases. (inferred)

### D9 — No additional consent gate; fail-closed on money movement
**Chosen:** refunds/renewals/dunning introduce no net-new learner PII beyond 029, so no extra consent gate;
the learner self-service refund window defaults **off** (`BillingConfig.selfServiceRefundEnabled=false`),
end-of-period cancel moves no money, and immediate-with-proration refunds are admin-only. **Why:** consistent
with the spec's Clarifications and Art. V/VI posture — money movement is fail-closed by default; dunning/
renewal messages ride 033's existing `contact_details` consent gate, not a new one.

## Open follow-ups (carried, not blocking)
- Real 038 `CreditNotePort` and 039 `RevokeEntitlementPort` adapters replacing the defaults (D5, D6, D8).
- A live PSP auto-charge SDK behind a port so renewal/retry can charge a stored mandate directly rather than
  awaiting the 028 webhook (D3).
- Per-plan / per-subscriber dunning-schedule overrides and a Redis `Idempotency-Key` dedup layer on top of the
  refund unique constraint, if metrics demand them (D1, D4).
- Admin refund + dunning console and learner "manage / cancel subscription" UI in the web/admin surfaces over
  the regenerated `@repo/api-client`.
- Soft-delete columns on the 029 billing models (029 left these a follow-up; 042 keeps `Refund` append-only and
  uses `status`/`void` transitions rather than deletes).
