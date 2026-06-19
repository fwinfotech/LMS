# Research: Paid Entitlement Resolver

**Feature ID:** `039-entitlement-resolver-billing`

Brief record of the key decisions made building the slice, and the alternatives weighed. Several entries
note where the implementation deliberately narrowed the source prompt's scope or where it supersedes the
interim behavior shipped by 029.

## Decisions

### D1 — An explicit `Entitlement` record replaces 029's derived live check
029 (`BillingEntitlementService.isEntitled`) computes entitlement *implicitly* from invoice/subscription
state with no stored record, no lifecycle, and no signal. **Chosen:** a first-class `Entitlement`
aggregate with `state ∈ live | revoked`, `grantedAt`/`revokedAt`, and the `source` that backs it, written
on each source becoming valid and flipped on each source becoming invalid. **Alternative:** keep deriving
the answer live (029's approach). **Why:** the spec's whole premise (FR-004/005/009, SC-005) is a
granted/revoked **lifecycle** with a transition announced exactly once — access must flip on a *recorded*
transition, not be recomputed implicitly, and there must be "no place left where the answer is silently
allow". A derived read cannot emit a `granted`/`revoked` transition or carry a seat-grant source. The
derived check is **superseded**, not extended.

### D2 — Resolution answers from live state with no positive caching
**Chosen:** `EntitlementResolverService.isAllowed` reads the live entitlement set for `(account, course)`
on each call (one tenant-scoped indexed read), returning allow iff any source is `live`. **Alternative:** a
TTL'd positive cache of the allow answer. **Why:** the Clarification fixes immediate effect for grants and
revocations (SC-002/SC-003); a positive cache could serve a just-revoked source as live within its TTL. Any
future read-through optimization MUST be invalidated on the grant/revoke transition (Art. VIII — cache is
never the source of truth).

### D3 — Grant/revoke are exactly-once per source transition
**Chosen:** `@@unique(tenantId, accountId, courseId, sourceKind, sourceRef)` makes the grant idempotent —
a `create` that hits P2002 is treated as an idempotent no-op (no duplicate row, no duplicate
`EntitlementGranted`); revoke flips `live → revoked` once and a re-fire on an already-revoked row is a
no-op (no duplicate `EntitlementRevoked`). **Alternative:** a "load then insert/flip if absent" check.
**Why:** the triggering signals (payment-settle, refund report, subscription expiry sweep, seat admin) may
arrive more than once (FR-004/005, SC-005); the unique index + monotonic state machine is race-safe under
duplicate/retried delivery where a check-then-write has a TOCTOU window — the same pattern 016 uses for
idempotent completions and 029 uses for exactly-once settlement.

### D4 — This module fills the 008 `ENTITLEMENT` port; no enrollment call-site change
**Chosen:** `EntitlementResolverService` implements `EntitlementPort` and the module rebinds the `ENTITLEMENT`
token (and the `EntitlementRegistry.register(...)` call) from 029's `BillingEntitlementService` to this
resolver, so `EnrollmentsService.enroll` (which already calls `this.entitlement.isAllowed(...)`) and content
access defer to the real provider unchanged (FR-007, SC-008). **Alternative:** 015 reaches into the
entitlement module directly. **Why:** keeps the dependency inverted (015 depends on a port; 039 supplies the
adapter) per Art. XII, and is exactly the "single decision point billing later fills" that 035 specified —
the move from interim derived/default-allow to the real resolver needs no call-site change.

### D5 — Multi-source coverage via an "any live source" combinator
**Chosen:** access is open while **any** live entitlement covers the course and closes only when **no** live
source remains (FR-006, SC-004); the resolver `OR`s over the live set and the revoke path only suspends an
enrollment when the *last* covering source is revoked. **Alternative:** a single "current" entitlement per
course. **Why:** the spec allows an account to hold more than one entitlement to the same course (a separate
purchase, a subscription, a seat) and demands that revoking one not close access while another is live —
a single-row model would lose that.

### D6 — Refunds consumed via a thin `RefundReportPort` (029 owns refunds)
**Chosen:** a `RefundReportPort` over 029's refund line items drives `revokeForRefundedResources`; a partial
refund revokes only the refunded resource's entitlements, a full refund revokes all of the purchase's
(FR-015). **Alternative:** own refund logic here. **Why:** FR-011 fixes refunds (and their line items) as
029-owned; this feature only reacts. 029 has not yet built refunds (per its plan's deferred follow-ups), so
the port is the seam where 029's refund slice plugs in without this feature changing. (inferred)

### D7 — Subscription expiry via a configurable grace window + periodic sweep
**Chosen:** an entitlement from a subscription stays live until `currentPeriodEnd + ENTITLEMENT_GRACE_WINDOW_HOURS`
(default 0 = immediate close), enforced by a `@nestjs/schedule` interval sweep that revokes lapsed
subscription entitlements idempotently (FR-014). **Alternative:** a dedicated BullMQ expiry queue, or
computing expiry live in the resolver. **Why:** the platform has no billing queue wired (029 plan); a
periodic tenant-safe sweep is sufficient because revoke is exactly-once, and the resolver still double-checks
liveness so a not-yet-swept lapsed entitlement is not served as live. The fail-closed default (0) ensures
paid access never extends past the paid period unless an operator opts into a grace period.

### D8 — Only the admin seat-grant path ships; seat-block purchase deferred to 029
**Chosen:** the `seat` source and its grant/revoke lifecycle are modeled identically to purchase/subscription,
exercised via an administrative `POST /assign` / `DELETE` path (P4 thin slice). **Alternative:** defer seats
entirely, or build the B2B seat-block purchase flow. **Why:** the spec's P4 scope note fixes exactly this
split — the seat source ships so P4 is independently testable, while the seat-block **purchase** flow stays
with 029. Building the purchase flow here would pull pricing/checkout into this feature (FR-011).

### D9 — Revocation suspends the enrollment (preserves the record), with auto-restore
**Chosen:** when the last covering source is revoked and an active enrollment exists, set the enrollment to
`access_suspended` via a new `EnrollmentAccessPort` (a new `Enrollment.status` value); a later re-grant of
any covering source restores it to `active` (FR-013). **Alternative:** withdraw the enrollment on revoke.
**Why:** the Clarification fixes preservation of learner progress/history; withdrawal would destroy progress
and force re-enrollment. Withdrawal remains a separate explicit learner/admin action in 015.

### D10 — Distinct `ENTITLEMENT_REQUIRED` refusal code, no extra consent gate
**Chosen:** the "no entitlement" refusal carries a stable `ENTITLEMENT_REQUIRED` code (re-coded from 015's
`EntitlementDeniedError`), mapped to 403, distinguishable from not-enrolled (404) and not-authorized (403
`FORBIDDEN`) (SC-001); no net-new PII beyond 029/015, so no extra consent gate. **Why:** Art. X requires a
machine-readable code, not a new status; the localized message comes via the i18n boundary for free.
(inferred for the consent-gate decision, consistent with 016/035.)

## Open follow-ups (carried, not blocking)
- 029's refund slice itself (refund line items, the `RefundReportPort` producer) and the B2B seat-block
  **purchase** flow (D6, D8).
- An invalidation-on-transition read-through cache of the resolve answer if read volume grows (D2, Art. VIII).
- Promoting the expiry sweep to a BullMQ queue with a DLQ if subscription volume demands it (D7).
- Per-plan / per-product grace windows if operators need finer control than the single env window (D7).
- A learner-facing "access ended" notification and a seat-admin UI surface consuming the
  `EntitlementRevoked`/`EntitlementGranted` events (D1).
