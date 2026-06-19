# Research: Coupons & B2B Seat Licensing

**Feature ID:** `041-coupons-seat-licensing`

Brief record of the key decisions made designing the slice, and the alternatives weighed. This slice
extends **029 (billing)** — which today only sells a single per-course price (`BillingProduct`) or a flat
subscription (`BillingPlan`) and settles exactly-once on `BillingPayment(tenantId, idempotencyKey)` — with
three concepts billing has no notion of: a discount **coupon**, a B2B **seat pool/assignment**, and a free
**trial**. It composes **015 (enrollments)** for the access grant (`EnrollmentsService.enroll`) and the
live access decision via the **008 `EntitlementRegistry`** that 029 already populates with
`BillingEntitlementService.isEntitled`.

## Decisions

### D1 — Coupon applies at settlement, as a discount on the invoice amount; never a separate ledger
**Chosen:** a coupon is applied at **checkout/settlement time** by reducing the `amountCents` due on the
`BillingInvoice` (computed as `max(0, price − discount)`), recording one `CouponRedemption` row in the same
transaction as the settling `BillingPayment`. **Alternative:** a credit-note/adjustment ledger that issues a
balancing entry against a full-price invoice. **Why:** 029's invariant **INV-2 AMOUNT-INTEGRITY** requires a
payment's `amountCents` to equal its invoice's `amountCents`; the cleanest way to honor that and the
clamp-to-zero rule (FR-004, the spec's Clarification) is to lower the invoice amount up front, so the
existing `BillingService.pay` exactly-once path settles the *discounted* amount unchanged. A separate credit
ledger would fight INV-2 and risk producing the refund/payout the Clarification explicitly forbids
("never go negative … MUST NOT produce a credit, refund, or payout").

### D2 — Clamp-to-zero via the value object, and a zero-amount invoice settles with a synthetic payment
**Chosen:** `Money.applyDiscount` returns `max(0, price − discount)`; a percentage code computes
`round(price * pct / 100)` then clamps. A coupon that drives the amount to **0** still produces a settled
(paid) invoice and an entitlement grant, recorded as a `BillingPayment` of `amountCents: 0` carrying the
buying-intent `idempotencyKey` (so the existing exactly-once path is reused verbatim). **Alternative:** a
distinct "free settlement" code path that skips `BillingPayment`. **Why:** reusing `pay` keeps **one**
exactly-once settlement path (INV-1) and one place that flips `BillingInvoice.status='paid'` and grants
entitlement (INV-4 SINGLE-PAID-FLIP). A free purchase is "a `0` payment", not a special case. (inferred)

### D3 — At-most-one coupon per purchase, enforced by a nullable FK on the invoice (no stacking)
**Chosen:** the open `BillingInvoice` carries an optional `couponId` + `discountCents`; applying a code
**replaces** any prior code on the still-open invoice (recompute `amountCents` from the product price each
time, never compound), and a redemption row is written **only on settlement**. **Alternative:** a
join table allowing many codes per invoice with a summed discount. **Why:** the spec Clarification fixes
"at most one coupon per purchase (no stacking); the single applied code replaces any prior code; stacking is
explicitly refused" (FR-005). A single nullable FK makes "exactly one redemption per settled purchase"
structurally true and makes recompute-from-price (not from the already-discounted amount) the obvious path.

### D4 — Redemption caps enforced under a row lock at settlement, not at apply-preview
**Chosen:** the total-cap and per-learner-cap checks run inside the settlement transaction, taking a
`SELECT … FOR UPDATE` on the `Coupon` row (and counting `CouponRedemption` rows for the learner) so two
concurrent settlements of the last remaining redemption cannot both succeed (SC-009). Applying a code to an
open invoice (the preview) also validates, but the **authoritative** cap enforcement is at settlement.
**Alternative:** rely on an optimistic `redeemedCount` increment with a unique constraint. **Why:** the
per-learner cap is a *count over rows* (`(tenant, coupon, learner)`), not a single uniqueness fact, so a
`FOR UPDATE` row lock on the coupon is the race-safe gate — the same pattern 029 uses for money and 015 uses
for the enroll race. A naive optimistic counter can over-redeem under burst (the SC-009 scenario).

### D5 — Coupon scope is matched against the invoice's course/category at apply time
**Chosen:** `Coupon.scope` is one of `any | course | category`; `scope=course` carries a `courseId`,
`scope=category` carries a `categoryId` (matched against the course's catalog category from 005/011 via a
`CourseCategoryLookup` port). Applying a code to an out-of-scope invoice is refused with
`CouponOutOfScopeError`. **Alternative:** scope by `BillingProduct`/`BillingPlan` id. **Why:** the spec
keys scope on "any purchase / a specific course / a category" (FR-003); course/category are the catalog
nouns learners and admins reason about, and a port keeps the catalog dependency inverted (Art. XII). A plan
(subscription) purchase only matches `scope=any` in this release (course/category scoping of a multi-course
plan is a documented follow-up).

### D6 — Seat pool is a counted aggregate; assign/revoke mutate counts under a row lock
**Chosen:** a `SeatPool` holds `totalSeats` / `assignedSeats` (`available = total − assigned`, a derived
read, never stored independently) bought against a course (`SeatLicense` style, the org-level licensing
006 anticipates). `assignSeat` takes `SELECT … FOR UPDATE` on the pool row, refuses when
`assignedSeats >= totalSeats` (`SeatPoolExhaustedError`), creates a `SeatAssignment(status='assigned')`,
increments `assignedSeats`, and **grants access by calling `EnrollmentsService.enroll` + recording the
seat-derived entitlement** — all in one transaction. **Alternative:** compute `assigned` by counting active
assignment rows on every read (no stored counter). **Why:** the spec's headline invariant is
"total = assigned + available and assigned-plus-available never exceeds total" proven by the invariant gate
(SC-002); a stored `assignedSeats` guarded by a row lock makes the exhaustion check and the reconciliation
invariant atomic and cheap, and the lock is what makes concurrent "assign the last seat" safe (mirrors D4).
A reconciliation test asserts `assignedSeats == count(active assignments)`.

### D7 — Seat-/trial-granted access flows through the existing entitlement registry, not a parallel paywall
**Chosen:** this feature registers a **second entitlement resolver** into the 008 `EntitlementRegistry`
(alongside billing's) — `SeatTrialEntitlementService.isEntitled` returns `true` when the learner holds an
active `SeatAssignment` or a non-expired active `Trial` for the course. The `EntitlementRegistry` is
extended from a single resolver to a **chain that allows if any resolver allows** (`some`), so paid content
is gated *consistently* however access was obtained — full price, discounted purchase, assigned seat, or
active trial (FR-014). **Alternative:** have this feature write `BillingInvoice(status='paid')` rows to
piggyback on billing's resolver. **Why:** a seat/trial grant is *not* a payment; modeling it as a fake paid
invoice corrupts billing's money model. A composable resolver chain keeps each grant source owning its own
truth while the access *decision* stays single and consistent. The registry change is additive and
backward-compatible (a single registered resolver behaves as before).

### D8 — Assignment is idempotent on `(tenant, pool, learner)`; revoke is reversible (status, not delete)
**Chosen:** a partial-unique constraint guarantees **at most one `assigned` assignment** per
`(tenant, pool, learner)`; a repeated assign request is a no-op returning the existing assignment and
consuming no extra seat (FR-008, SC-003). `revoke` flips the row to `status='revoked'` with `revokedAt`
(never deletes — FR-010), decrements `assignedSeats`, and **withdraws the seat-derived entitlement and
enrollment access** (calls `EnrollmentsService.withdraw`) while **leaving `LessonCompletion`/progress rows
untouched** (the spec Clarification: progress retained, freed seat reassignable immediately, no cooldown).
**Alternative:** delete the assignment row on revoke. **Why:** the spec mandates the historical record is
preserved ("the assignment becomes inactive, not erased") and reassignment resumes from retained progress;
a partial unique on `status='assigned'` lets a freed seat be reassigned immediately to the same learner
while the prior `revoked` row stays for audit.

### D9 — Trial entitlement is computed-on-read (fail-closed); a scheduler sweep lapses rows for hygiene
**Chosen:** a `Trial(status, startsAt, expiresAt)` grants access **only while `status='active'` AND
`expiresAt > now`** — the entitlement resolver (D7) evaluates this live, so an expired trial returns
**no access immediately at the window's end with zero manual intervention** (SC-007), even before any
background job runs. A **scheduler-mode worker sweep** (the retention-module pattern: `FOR UPDATE SKIP
LOCKED` over `Trial WHERE status='active' AND expiresAt <= now`) flips lapsed rows to `status='lapsed'` and
emits `TrialLapsed` for hygiene/notifications. **Alternative:** rely solely on a BullMQ delayed job fired at
`expiresAt` to flip the row, with the access check trusting the stored status. **Why:** access correctness
**MUST NOT depend on a job having run** (fail-closed on money/consent, Art. VIII spirit) — computing the
window live makes lapse instantaneous and the sweep merely materializes the state and notifies. There is
**no auto-charge** at trial end (spec Clarification, FR-012): conversion is an explicit learner-initiated
`checkoutCourse` + `pay`. At most one trial per `(tenant, learner, offering)` via a unique constraint
(SC-007).

### D10 — Assignment targets must already be org members; a member is an `Account` in the tenant
**Chosen:** `assignSeat` refuses with `LearnerNotMemberError` unless the target learner is an **active
`Account` whose `tenantId` equals the pool's tenant** (membership in 006/008 is modeled as an `Account`
row carrying `tenantId` + `role`, per `packages/database/prisma/schema.prisma`). Assignment **never**
creates, invites, or onboards an account. **Alternative:** auto-invite a non-member on assignment.
**Why:** the spec Clarification fixes "the learner MUST already be a member … assignment never invites or
creates a member" (FR-018); inviting is a separate explicit membership action (008's invitation flow). A
`MemberLookup` port keeps the dependency inverted.

### D11 — Authorization: admin-gated management, self-service apply/trial — reuse `PolicyService`
**Chosen:** creating coupons, buying pools, and assign/revoke require `PolicyService.canManageMembers`
(org-admin), exactly as 029 gates product/plan creation; a learner may **apply a code to their own
checkout** and **start their own trial** (or an admin may start one on a learner's behalf, reusing the
015 `assertCanManage` self-or-admin shape). Refused otherwise with `ForbiddenError` (403). **Why:** matches
FR-015/SC-008 and reuses the exact authz primitive already in `BillingService.assertAdmin` and
`EnrollmentsService.assertCanManage`, so there is no parallel role logic to drift.

### D12 — Money is integer cents, INR default, locale-rendered; reuse 029's `Currency` convention
**Chosen:** all amounts are integer `*_cents`; `currency` defaults to `INR`; `discountCents` and the
discounted `amountCents` are integers; 007/`@repo/i18n` renders locale-correct currency at the boundary
(FR-017). **Why:** 029 already standardized integer-cents + INR default with no floats; this slice inherits
it verbatim so a discount never introduces a fractional-currency bug.

## Open follow-ups (carried, not blocking)
- Category-/course-scoped coupons against a multi-course **plan** purchase (D5 limits plan purchases to
  `scope=any` in this release).
- Coupon stacking / promotional campaigns (multi-code), explicitly out of scope per FR-005.
- A `BullMQ` delayed job fired exactly at `expiresAt` as a complement to the scheduler sweep (D9) if
  near-real-time `TrialLapsed` notification latency is required.
- Trial → paid **auto-convert** with a stored instrument is explicitly **excluded** (FR-012); a future
  consent-gated, learner-opted auto-renew would be a separate spec.
- Outbox business events for `SeatAssigned` / `SeatRevoked` / `CouponRedeemed` are emitted; additional
  consumers (analytics 037, notifications) subscribe as they ship (single-owner per event, Art. XIV).
- A seat-pool **top-up / resize** flow and pool **expiry** (term licenses) — pools are perpetual in this
  release.
