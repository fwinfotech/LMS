# Implementation Plan: Coupons & B2B Seat Licensing

**Feature ID:** `041-coupons-seat-licensing`
**Inputs:** `speckit-prompts/041-coupons-seat-licensing/plan.md` · spec: `specs/041-coupons-seat-licensing/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(Admin coupon/seat console and the
  learner apply-code / start-trial UI land in the web/admin surfaces (030/040-series) on React 19; no UI
  is built in this slice.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`, class-validator
  + `ValidationPipe`; `@repo/shared-kernel` (`Clock`, `IdGenerator`, `AuditRecordPort`, typed errors
  `ConflictError`/`ForbiddenError`/`NotFoundError`); `@repo/jobs` (`appendToOutbox`, scheduler tick helpers
  `isTickMissed`/`nextTick`); reuses **029**'s `BillingService` (`checkoutCourse`/`pay`),
  `BillingEntitlementService`, and `BillingInvoice`/`BillingPayment` models; **015**'s `EnrollmentsService`
  (`enroll`/`withdraw`); **008**'s `EntitlementRegistry` + `PolicyService.canManageMembers`.
- **Storage:** PostgreSQL — new Prisma models `Coupon`, `CouponRedemption`, `SeatPool`, `SeatAssignment`,
  `Trial` (all `tenant_id`, tenant-aware indexes). Reuses 029's `BillingInvoice`/`BillingPayment` for
  discounted/seat-pool settlement and the 003 outbox table. Raw SQL via `FOR UPDATE` (coupon + pool row
  locks) and `FOR UPDATE SKIP LOCKED` (trial lapse sweep); a `migrations-extra` partial-unique index on
  `seat_assignment WHERE status='assigned'`.
- **Testing:** Vitest — unit (`applyDiscount` clamp-to-zero / percent-bps rounding / never-negative),
  integration (apply→settle records one redemption; assign grants entitlement + enrollment + decrements;
  revoke withdraws access + retains progress + frees seat; trial grants then lapses; member-gate refusal),
  invariants-gate (`coupons-seats.invariant.test.ts`: clamp-to-zero, one-coupon, cap-under-burst,
  seat-reconcile, assign-idempotent, revoke-retains, trial-one, trial-window, tenant-isolation,
  member-only, admin-only authz). Clock injected for determinism. Contract via the shared OpenAPI emit.
- **Target Platform:** api (`modules/coupons-seats`) + the `scheduler`-mode worker for the trial-lapse
  sweep (`apps/worker`). No new web/admin UI in this slice.
- **Project Type:** SpecKit "Web application" structure; this slice touches `apps/api` and `apps/worker`
  (the admin/learner UI ships in the web surfaces later).
- **Performance Goals:** apply-coupon preview p95 < 250ms; seat assign/revoke p95 < 400ms (one row lock +
  one enroll/withdraw); entitlement access-check (the chained resolver) p95 < 300ms (inherits 029's
  budget); learner reaches assigned paid content in ≤ 3 steps after assignment (SC-001).
- **Constraints:** tenant isolation (IV) on every coupon/pool/assignment/trial query; resource-scoped
  authz (V) — admin-gated create/buy/assign/revoke via `canManageMembers`, learner-self apply/trial;
  domain-enforced invariants (II) — clamp-to-zero money (FR-004), one-coupon-no-stacking (FR-005), caps
  under burst (FR-002), seat reconciliation + idempotent assign (FR-006/008/009), revoke-retains-progress
  (FR-010), one-trial + live window (FR-011/012); typed errors 403 forbidden / 409 invalid-state
  (exhausted/expired/stacking) / 422 validation / 404 not-found (X); `Idempotency-Key` on create/buy/
  assign/trial POSTs (X); `/v1`; INR default + locale render (XV/FR-017); append-only audit on every
  sensitive action (II/IX). No net-new PII beyond an account-id reference, so no extra consent gate beyond
  what 015/029 established.
- **Scale/Scope:** tens of coupons per org with bursty redemption at promo launch; pools of tens-to-
  hundreds of seats; assign/revoke admin-driven (low write rate, must reconcile exactly); trials
  high-volume reads, lapse sweep batched off the request path.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Invariants live in the domain (`applyDiscount` clamp; the
  pool/coupon `FOR UPDATE` gates; the partial-unique on active assignments); use cases are pure
  (`CouponsService`/`SeatsService`/`TrialsService` hold no HTTP/transport code — Prisma/Redis behind the
  service via the established `getClient` + ports pattern from 029); every query carries `tenant_id` (IV);
  resource-scoped authz reuses `PolicyService.canManageMembers` and the 015 self-or-admin shape (V); money
  never goes negative and settlement reuses 029's exactly-once `pay` (II); seat/trial access flows through
  the 008 `EntitlementRegistry` chain — producing features are not called directly, access stays single
  and consistent (XII/XIV); outbox events single-owner (XIV); typed errors + `Idempotency-Key` + `/v1` (X);
  trial lapse off the request path, idempotent, retry-safe (VII); INR default (XV).
- [x] Gate 2 (post-design): re-checked. Clamp-to-zero, one-coupon, cap-under-burst, seat-reconcile,
  idempotent-assign, revoke-retains-progress, trial-one/window, tenant-isolation, member-only, and
  admin-only authz are proven by `coupons-seats.invariant.test.ts` in `test:invariants:gate`. The
  `EntitlementRegistry` change is **additive** (single-resolver behavior preserved → backward-compatible).
  Deviations from the prompt's fuller scope (no multi-code stacking, no trial auto-charge, no plan-scoped
  coupons, no pool resize/expiry, no dedicated BullMQ delayed lapse job, no OpenAPI/client regen in-slice)
  are recorded in Complexity Tracking — all are scope reductions honoring the spec Clarifications, not
  constitution violations.

## Design notes

- **data-model.md:** entities `Coupon`, `CouponRedemption`, `SeatPool`, `SeatAssignment`, `Trial`; value
  object `Money.applyDiscount` (clamp-to-zero, FR-004); read models `SeatPoolView` / `CouponPreview`.
  Invariants INV-COUPON-CLAMP / INV-ONE-COUPON / INV-CAP / INV-SEAT-RECONCILE / INV-SEAT-IDEMPOTENT /
  INV-REVOKE-RETAINS / INV-TRIAL-ONE / INV-TRIAL-WINDOW / INV-TENANT / INV-MEMBER. Events `CouponRedeemed`,
  `SeatAssigned`, `SeatRevoked`, `TrialStarted`, `TrialLapsed` via the 003 outbox. One Prisma migration +
  a `migrations-extra` partial-unique on active assignments.
- **contracts/:** REST under `/v1` — `POST /coupons`, `GET /coupons`,
  `POST|DELETE /billing/courses/:courseId/checkout/coupon`, `POST /seats/pools`, `GET /seats/pools[/:id]`,
  `POST /seats/pools/:poolId/assignments`, `DELETE /seats/pools/:poolId/assignments/:learnerId`,
  `POST /trials`, `GET /trials/mine`. Settlement reuses 029's `POST /v1/billing/pay`. Typed errors 403/
  409(exhausted/expired/stacking/not-member)/422/404; `Idempotency-Key` on the create/buy/assign/trial
  POSTs; OpenAPI 3.1; `@repo/api-client` regen is a batched follow-up (matching 029).
- **application:** `CouponsService` (`createCoupon`, `listCoupons`, `applyToCheckout`, `removeFromCheckout`),
  `SeatsService` (`buyPool`, `assignSeat`, `revokeSeat`, `getPool`), `TrialsService` (`startTrial`,
  `listMine`, `lapseDue`), and `SeatTrialEntitlementService.isEntitled`. Transactional boundaries:
  apply-then-settle records the redemption inside 029's `pay` tx under a coupon `FOR UPDATE`; assign/revoke
  wrap the pool-lock + enroll/withdraw + counter update in one tx. No HTTP/SQL-formatting in the services.
- **infrastructure:** Prisma reads/writes via `getClient('primary')` (the 029 idiom); coupon & pool row
  locks via `$queryRaw … FOR UPDATE`; `MemberLookup` (active `Account` in tenant) and `CourseCategoryLookup`
  adapters behind ports; `SeatTrialEntitlementService` registered into the 008 `EntitlementRegistry`
  (extended to an allow-if-any chain) at `onModuleInit`; the scheduler sweep uses `FOR UPDATE SKIP LOCKED`
  over due trials (retention-module pattern) and `appendToOutbox` for `TrialLapsed`.
- **presentation:** thin controllers (`CouponsController`, `SeatsController`, `TrialsController`,
  `@Controller({ version: '1' })`, `@UseGuards(JwtAuthGuard)`); DTOs validated by class-validator
  (`whitelist`/`forbidNonWhitelisted`); admin guard via `canManageMembers` in the service; `Idempotency-Key`
  honored on non-idempotent POSTs.
- **frontend:** none in this slice — the admin coupon/seat console and the learner apply-code / start-trial
  flows ship with the web/admin surfaces over `@repo/api-client` + `@repo/design-tokens`, localized + a11y.
- **observability:** spans on apply/settle, assign/revoke, trial start/lapse; structured logs carry
  `tenantId`/`couponId`/`poolId`/`assignmentId`/`trialId` (no card data, no PII beyond ids); SLO signals —
  redemption rate, seat-assign latency, trial-lapse sweep lag / missed-tick alarm.
- **quickstart.md:** create a percentage and an over-price fixed coupon (clamp to free); apply + settle
  one redemption (prove no-stacking + cap refusal); buy a pool, assign (entitlement + enrollment + count),
  revoke (access gone, progress retained, seat freed), reassign; start a trial (access granted), force the
  window past and confirm access lapses with no charge; prove tenant isolation and member-only refusals.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Discount applied to the invoice `amountCents` (settlement reuses 029's `pay`), no separate credit ledger | Honors 029 INV-2 AMOUNT-INTEGRITY and the clamp-to-zero Clarification (FR-004) while keeping one exactly-once settlement path | A credit/adjustment ledger fights INV-2 and risks the refund/payout the spec forbids |
| A `0`-amount coupon settles as a `0` `BillingPayment` (not a special "free" path) | Reuses the single INV-1/INV-4 settle-and-grant path; "free" is just a zero payment | A separate free-grant path duplicates the paid-flip + entitlement logic and can drift |
| Seat/trial access via a **second** entitlement resolver chained into the 008 registry (allow-if-any) | Keeps the access decision single and consistent across full-price/discount/seat/trial (FR-014) without inverting layering | Writing fake paid `BillingInvoice` rows to reuse billing's resolver corrupts the money model |
| Stored `assignedSeats` counter guarded by a pool `FOR UPDATE` lock | Makes the exhaustion check + reconciliation invariant atomic and the last-seat race safe (SC-002/003) | Counting active rows on every assign is racier and slower; a reconciliation test keeps the counter honest |
| Trial lapse is **computed-on-read**; the scheduler sweep only materializes state + notifies | Access must lapse instantly at the window end with zero manual intervention and never depend on a job having run (FR-012/SC-007) | Trusting a stored status set by a job leaves a window where an expired trial still grants access |
| Trial-lapse via a scheduler `FOR UPDATE SKIP LOCKED` sweep, no dedicated BullMQ delayed job | The sweep is the established retention-module pattern and is sufficient since access is already live-evaluated | A per-trial delayed job adds queue surface for only marginally lower `TrialLapsed` latency — deferred follow-up |
| No trial auto-charge / convert-with-stored-instrument endpoint | The spec Clarification forbids auto-billing (FR-012); conversion is an explicit paid purchase | Auto-charge violates fail-closed-on-money/consent and risks billing a minor without an affirmative action |
| No coupon stacking / multi-code; `scope='course'\|'category'` only for course purchases (plans match `any`) | The spec fixes at-most-one-coupon (FR-005); plan-scoped coupons have no consumer in this release | Stacking/plan-scope add unbounded-discount and matching complexity with no current need — documented follow-ups |
| No OpenAPI doc / `@repo/api-client` regeneration for these routes in-slice | Routes are exercised by integration/contract suites; client generation is batched, exactly as 029 did | Deferred follow-up; does not affect the correctness invariants |
| No pool top-up/resize or term-limited (expiring) pools | Pools are perpetual bulk buys in this MVP; resize/expiry have no acceptance scenario here | Adds aggregate state with no current scenario — documented follow-up |
