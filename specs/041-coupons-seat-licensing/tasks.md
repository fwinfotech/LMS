# Tasks: Coupons & B2B Seat Licensing

**Feature ID:** `041-coupons-seat-licensing` · plan: `specs/041-coupons-seat-licensing/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This slice ships API + the `scheduler`-mode
> worker trial-lapse sweep only — no web/admin/mobile UI (the admin coupon/seat console and learner
> apply-code / start-trial flows land in the 030/040-series surfaces later).

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/coupons-seats` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `coupons-seats.tokens.ts` (`COUPON_REPOSITORY`,
  `SEAT_POOL_REPOSITORY`, `SEAT_ASSIGNMENT_REPOSITORY`, `TRIAL_REPOSITORY`, `MEMBER_LOOKUP`,
  `COURSE_CATEGORY_LOOKUP`, `CLOCK`, `ID_GENERATOR`, `AUDIT_RECORD`). [BILLING-SEATS]
- [ ] T002 [setup] Add `TRIAL_DEFAULT_DAYS` (and reuse the `INR` currency default) to the api config schema
  with validation in `apps/api/src/config/`; document the worker `scheduler`-mode entry the trial sweep
  registers under. [BILLING-SEATS]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `Coupon`, `CouponRedemption`, `SeatPool`, `SeatAssignment`, `Trial`
  to `packages/database/prisma/schema.prisma` (fields, enums-as-strings, `@@map` snake_case, indexes:
  `Coupon @@unique([tenantId, code])` + `@@index([tenantId, active])`; `CouponRedemption
  @@unique([tenantId, invoiceId])` + `@@index([tenantId, couponId, learnerId])`; `SeatPool
  @@index([tenantId, courseId])`; `SeatAssignment @@index([tenantId, poolId, learnerId])` +
  `@@index([tenantId, courseId, learnerId, status])`; `Trial @@unique([tenantId, learnerId, courseId])` +
  `@@index([tenantId, courseId, learnerId, status])` + `@@index([status, expiresAt])`); add an optional
  `couponId` + `discountCents` to `BillingInvoice`; create the migration; update the test-harness TRUNCATE
  list. [BILLING-SEATS]
- [ ] T011 [schema] Add `prisma/migrations-extra/` raw-SQL partial-unique index
  `CREATE UNIQUE INDEX seat_assignment_active_uq ON seat_assignment (tenant_id, pool_id, learner_id)
  WHERE status = 'assigned';` (INV-SEAT-IDEMPOTENT backstop); ensure it is applied by the migrations-extra
  runner. [BILLING-SEATS]
- [ ] T012 [test] Schema/invariant test in
  `apps/api/src/modules/coupons-seats/coupons-seats.schema.test.ts`: the partial unique rejects a second
  `assigned` row for the same `(tenant, pool, learner)` but allows it after the prior is `revoked`;
  `CouponRedemption` unique rejects a second redemption per `(tenant, invoiceId)`; `Trial` unique rejects a
  second trial per `(tenant, learner, courseId)`; cross-tenant rows coexist. [BILLING-SEATS]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `Money.applyDiscount(priceCents, coupon)` in
  `apps/api/src/modules/coupons-seats/domain/money.ts`: `fixed` → `discount = min(amountCents, price)`;
  `percent` → `discount = min(round(price * percentBps / 10000), price)`; `amountCents = max(0, price −
  discount)` (clamp-to-zero, never negative, never a credit — FR-004). [BILLING-SEATS]
- [ ] T021 [test] Unit tests in
  `apps/api/src/modules/coupons-seats/domain/money.test.ts`: percent-bps rounding, fixed over-price clamps
  to `0`, discount never exceeds price, result never negative, `0`-amount stays a settle (not a credit). [BILLING-SEATS]
- [ ] T022 [domain] Read models + ports + typed errors in
  `apps/api/src/modules/coupons-seats/domain/`: `SeatPoolView` (`availableSeats = totalSeats −
  assignedSeats`, computed) and `CouponPreview`; ports `CouponRepository`, `SeatPoolRepository`,
  `SeatAssignmentRepository`, `TrialRepository`, `MemberLookup` (`isActiveMember`), `CourseCategoryLookup`
  (`categoryOf`); typed errors `CouponCodeTakenError` (409), `CouponNotFoundError` (422),
  `CouponExpiredError`/`CouponOutOfScopeError`/`CouponExhaustedError`/`CouponPerLearnerCapError`/
  `CouponStackingError` (409, each with a machine-readable `reason`), `SeatPoolExhaustedError` (409),
  `LearnerNotMemberError` (409), `SeatAssignmentNotFoundError` (404),
  `TrialAlreadyExistsError` (409), `ForbiddenError` (403), `NotFoundError` (404). [BILLING-SEATS]
- [ ] T023 [test] Unit tests in
  `apps/api/src/modules/coupons-seats/domain/coupon-eligibility.test.ts` for the pure scope/expiry/cap
  predicates and `SeatPoolView.availableSeats` derivation (never negative, reconciles with total). [BILLING-SEATS]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `CouponsService` in
  `apps/api/src/modules/coupons-seats/application/coupons.service.ts`: `createCoupon` (admin via
  `PolicyService.canManageMembers`, validate kind/scope coherence, audit `coupon.created`), `listCoupons`
  (admin, paginated/filtered), `applyToCheckout` (learner-self/admin; load open `BillingInvoice`, validate
  active/unexpired/in-scope via `CourseCategoryLookup`, replace any prior `couponId` — no stacking,
  recompute `amountCents` from product price via `applyDiscount`, return `CouponPreview`; refuse with the
  typed reason on failure, amount unchanged), `removeFromCheckout` (clear `couponId`/`discountCents`,
  restore full price). Clock + IdGenerator injected. [BILLING-SEATS]
- [ ] T031 [test] Use-case unit tests in
  `apps/api/src/modules/coupons-seats/application/coupons.service.test.ts` (in-memory ports, clock
  injected): create rejects duplicate code + incoherent kind/scope; apply reduces from price (never
  compounds), replaces prior code, clamps to zero, and refuses expired/out-of-scope/exhausted/per-learner-
  capped/stacking with the exact reason and unchanged amount; remove restores full price; non-admin
  create/list refused. [BILLING-SEATS]
- [ ] T032 [app] `SeatsService` in
  `apps/api/src/modules/coupons-seats/application/seats.service.ts`: `buyPool` (admin; open+settle a
  `course` `BillingInvoice` of `price * totalSeats` via 029's `BillingService` and record the pool in one
  tx, `totalSeats > 0`, audit `seatpool.purchased`), `getPool`/`listPools` (admin, returns `SeatPoolView`),
  `assignSeat` (admin; under pool `FOR UPDATE` lock — refuse exhausted, refuse non-member via `MemberLookup`,
  idempotent on `(tenant, pool, learner)` returning the existing assignment, else create `assigned`, grant
  via `EnrollmentsService.enroll`, increment `assignedSeats`, audit `seat.assigned`), `revokeSeat` (admin;
  flip to `revoked` + `revokedAt`, `EnrollmentsService.withdraw`, retain progress, decrement
  `assignedSeats`, freed seat immediately reassignable, audit `seat.revoked`). [BILLING-SEATS]
- [ ] T033 [test] Use-case unit tests in
  `apps/api/src/modules/coupons-seats/application/seats.service.test.ts`: buyPool requires admin + paid
  product + `totalSeats > 0`; assign grants enrollment + decrements available + is idempotent (repeat
  consumes no seat) + refuses exhausted + refuses non-member; revoke withdraws access, retains progress,
  frees the seat for immediate reassignment; non-admin refused. [BILLING-SEATS]
- [ ] T034 [app] `TrialsService` in
  `apps/api/src/modules/coupons-seats/application/trials.service.ts`: `startTrial` (learner-self or
  admin-on-behalf via the 015 self-or-admin shape; require a paid product, at most one per `(tenant,
  learner, course)` — else `TrialAlreadyExistsError`, grant via `EnrollmentsService.enroll`, set
  `expiresAt = now + TRIAL_DEFAULT_DAYS`, audit `trial.started`), `listMine` (live `active` computed against
  `expiresAt > now`), `lapseDue(now)` (flip due `active` trials to `lapsed`, emit `TrialLapsed`, audit
  `trial.lapsed` — called by the scheduler sweep; idempotent). Clock injected. [BILLING-SEATS]
- [ ] T035 [test] Use-case unit tests in
  `apps/api/src/modules/coupons-seats/application/trials.service.test.ts`: start grants access + sets the
  window + refuses a second trial of the same offering + refuses self-start for another learner without
  admin; `listMine` reflects live-active against an injected clock; `lapseDue` flips only due trials and is
  idempotent; never auto-charges. [BILLING-SEATS]
- [ ] T036 [app] `SeatTrialEntitlementService.isEntitled(tenantId, accountId, courseId)` in
  `apps/api/src/modules/coupons-seats/application/seat-trial-entitlement.service.ts`: returns `true` for an
  active `SeatAssignment` OR a live `Trial` (`status='active' AND expiresAt > now`) for the course;
  fail-closed otherwise. [BILLING-SEATS]
- [ ] T037 [test] Unit tests in
  `apps/api/src/modules/coupons-seats/application/seat-trial-entitlement.service.test.ts`: grants on active
  seat; grants on live trial; refuses on revoked seat, lapsed trial, expired-but-active-status trial
  (live window), and cross-tenant rows. [BILLING-SEATS]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaCouponRepository` in
  `apps/api/src/modules/coupons-seats/infrastructure/prisma-coupon.repository.ts` via `getClient('primary')`:
  create/list (tenant-filtered, soft-delete aware), find active by `(tenant, code)`, `redeemUnderLock`
  (`$queryRaw … FOR UPDATE` on the coupon row, count per-learner redemptions, enforce `maxRedemptions` /
  `maxPerLearner` — INV-CAP, write one `CouponRedemption`, increment `redeemedCount`, `appendToOutbox`
  `CouponRedeemed` — all in the caller's settlement tx). [BILLING-SEATS]
- [ ] T041 [test] Integration test (local Postgres) in
  `apps/api/src/modules/coupons-seats/infrastructure/prisma-coupon.repository.test.ts`: redemption written
  once per settled invoice, `redeemedCount` and per-learner caps enforced under concurrent last-slot
  settlement (no over-redeem), `CouponRedeemed` emitted once, tenant isolation on reads. [BILLING-SEATS]
- [ ] T042 [infra] `PrismaSeatPoolRepository` + `PrismaSeatAssignmentRepository` in
  `apps/api/src/modules/coupons-seats/infrastructure/`: pool create/read, `lockPool` (`$queryRaw … FOR
  UPDATE`), atomic `assignedSeats` inc/dec; assignment create (`assigned`), `findActive(tenant, pool,
  learner)`, `revoke` (flip status + `revokedAt`), entitlement read by `(tenant, course, learner, status)`;
  `appendToOutbox` `SeatAssigned` / `SeatRevoked` in the owning tx. [BILLING-SEATS]
- [ ] T043 [test] Integration test in
  `apps/api/src/modules/coupons-seats/infrastructure/prisma-seats.repository.test.ts`: assign decrements
  available + persists one active row; concurrent last-seat assign — exactly one wins (pool lock + partial
  unique); `assignedSeats == count(active)` reconciles; revoke retains progress + frees the seat; events
  emitted once. [BILLING-SEATS]
- [ ] T044 [infra] `PrismaTrialRepository` in
  `apps/api/src/modules/coupons-seats/infrastructure/prisma-trial.repository.ts`: create (unique on
  `(tenant, learner, course)`), find for learner, live-active read, and `sweepDue` (`$queryRaw … FOR UPDATE
  SKIP LOCKED` over `Trial WHERE status='active' AND expiresAt <= now`) flipping to `lapsed` + `appendToOutbox`
  `TrialLapsed` (idempotent, retry-safe). [BILLING-SEATS]
- [ ] T045 [test] Integration test in
  `apps/api/src/modules/coupons-seats/infrastructure/prisma-trial.repository.test.ts`: create rejects a
  second trial of the same offering; `sweepDue` flips only due trials, emits `TrialLapsed` once, is
  re-runnable without double-emit; tenant isolation. [BILLING-SEATS]
- [ ] T046 [infra] `PrismaMemberLookup` (active `Account` in tenant) and `PrismaCourseCategoryLookup`
  (`categoryOf` over the 005/011 catalog) adapters in
  `apps/api/src/modules/coupons-seats/infrastructure/`. [BILLING-SEATS]
- [ ] T047 [test] Integration test in
  `apps/api/src/modules/coupons-seats/infrastructure/lookups.test.ts`: `isActiveMember` true only for an
  active same-tenant account (false cross-tenant / inactive); `categoryOf` returns the course's category or
  null. [BILLING-SEATS]
- [ ] T048 [infra] Trial-lapse scheduler tick in `apps/worker/src/...` (`scheduler` mode): on each tick call
  `TrialsService.lapseDue(now)`; missed-tick guard via `@repo/jobs` `isTickMissed`/`nextTick`; structured
  logs carry `tenantId`/`trialId`; emits missed-tick alarm signal. [BILLING-SEATS]
- [ ] T049 [test] Integration test for the worker sweep in `apps/worker/src/...`: a due active trial is
  lapsed and `TrialLapsed` enqueued exactly once across two consecutive ticks. [BILLING-SEATS]

## Phase 6 — Presentation
- [ ] T050 [api] `CouponsController` in
  `apps/api/src/modules/coupons-seats/presentation/coupons.controller.ts`
  (`@Controller({ version: '1' })`, `JwtAuthGuard`): `POST /v1/coupons` (admin, `Idempotency-Key`),
  `GET /v1/coupons` (admin, paginated/filter `active`/`scope`),
  `POST /v1/billing/courses/:courseId/checkout/coupon` (apply/replace, returns `CouponPreview`),
  `DELETE /v1/billing/courses/:courseId/checkout/coupon` (remove); validated DTOs
  (`whitelist`/`forbidNonWhitelisted`); OpenAPI tag `coupons`. [BILLING-SEATS]
- [ ] T051 [test] Contract/e2e test in
  `apps/api/src/modules/coupons-seats/presentation/coupons.controller.test.ts`: create returns 201 +
  rejects non-admin (403) / duplicate code (409) / invalid body (422); apply returns the preview / clamps
  to zero / returns each typed refusal `reason` (409/422/404) leaving the amount unchanged; remove restores
  full price. [BILLING-SEATS]
- [ ] T052 [api] `SeatsController` in
  `apps/api/src/modules/coupons-seats/presentation/seats.controller.ts`: `POST /v1/seats/pools` (admin,
  `Idempotency-Key`), `GET /v1/seats/pools` + `GET /v1/seats/pools/:poolId` (admin, `SeatPoolView`),
  `POST /v1/seats/pools/:poolId/assignments` (admin, `Idempotency-Key`, idempotent),
  `DELETE /v1/seats/pools/:poolId/assignments/:learnerId` (admin); OpenAPI tag `seats`. [BILLING-SEATS]
- [ ] T053 [test] Contract/e2e test in
  `apps/api/src/modules/coupons-seats/presentation/seats.controller.test.ts`: buyPool 201 + non-admin 403 +
  `totalSeats<=0` 422; assign 201 (idempotent repeat returns same assignment, no extra seat) + exhausted
  409 + non-member 409 + unknown pool 404; revoke 200 + no-active-assignment 404. [BILLING-SEATS]
- [ ] T054 [api] `TrialsController` in
  `apps/api/src/modules/coupons-seats/presentation/trials.controller.ts`: `POST /v1/trials` (learner-self or
  admin-on-behalf, `Idempotency-Key`, idempotent on `(tenant, learner, course)`), `GET /v1/trials/mine`
  (live-active); OpenAPI tag `trials`. [BILLING-SEATS]
- [ ] T055 [test] Contract/e2e test in
  `apps/api/src/modules/coupons-seats/presentation/trials.controller.test.ts`: start 201 + second-trial 409
  + self-start-for-another-without-admin 403 + no-paid-product 404; `GET /trials/mine` returns live-active
  only. [BILLING-SEATS]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `CouponsSeatsModule` in `apps/api/src/modules/coupons-seats/coupons-seats.module.ts`:
  imports `AuthModule` (`PolicyService`, `EntitlementRegistry`), `BillingModule` (`BillingService`,
  `BillingEntitlementService`), `EnrollmentsModule` (`EnrollmentsService`); provides the three services +
  `SeatTrialEntitlementService` + the Prisma repos/lookups and binds all tokens; registers
  `SeatTrialEntitlementService` as a **second resolver** into the 008 `EntitlementRegistry` at
  `onModuleInit` (registry extended to allow-if-any — additive/backward-compatible, FR-014); hooks
  `CouponRepository.redeemUnderLock` into 029's `BillingService.pay` settlement tx so a coupon-bearing
  invoice records exactly one `CouponRedemption` and emits `CouponRedeemed`. Register the module in the api
  root module. [BILLING-SEATS]

## Safety invariants (Art. II — must be in `test:invariants:gate`)

Add `apps/api/src/modules/coupons-seats/coupons-seats.invariant.test.ts` to `test:invariants:gate`:

- [ ] INV-1 COUPON-CLAMP (FR-004): the discounted `amountCents = max(0, price − discount)` is never
  negative and the recorded `discountCents` never exceeds the original price — a code never produces a
  credit, refund, or payout.
- [ ] INV-2 ONE-COUPON (FR-005): an invoice references at most one `couponId`; applying a code replaces the
  prior (recompute from price, never compound); exactly one `CouponRedemption` exists per settled invoice.
- [ ] INV-3 CAP (FR-002, SC-009): a coupon's `redeemedCount` never exceeds `maxRedemptions` and a learner's
  redemptions never exceed `maxPerLearner`, even under concurrent last-slot settlement (FOR UPDATE lock).
- [ ] INV-4 SEAT-RECONCILE (FR-006/009, SC-002): for every pool `assignedSeats == count(active assignments)`
  and `0 <= assignedSeats <= totalSeats`; assigned + available never exceeds total.
- [ ] INV-5 SEAT-IDEMPOTENT (FR-008, SC-003): at most one `assigned` assignment per `(tenant, pool,
  learner)`; a repeated assign consumes no extra seat (partial unique + pool lock).
- [ ] INV-6 REVOKE-RETAINS (FR-010): revoke flips `status='revoked'` (never deletes), leaves
  `LessonCompletion`/progress untouched, and frees the seat for immediate reassignment (no cooldown).
- [ ] INV-7 TRIAL-ONE (FR-011, SC-007): at most one `Trial` per `(tenant, learner, courseId)`.
- [ ] INV-8 TRIAL-WINDOW (FR-012, SC-007): trial access is granted only while `status='active' AND
  expiresAt > now` (evaluated live, no auto-charge); access lapses at the window end with zero manual
  intervention.
- [ ] INV-9 TENANT (FR-013, SC-006): every coupon/redemption/pool/assignment/trial read & write is filtered
  by `tenantId`; a code or pool in one org affects 0 purchases or learners in another.
- [ ] INV-10 MEMBER (FR-018): a seat is assigned only to an active `Account` whose `tenantId` equals the
  pool's tenant; assignment never creates or invites a member.
- [ ] INV-11 ADMIN-ONLY (FR-015, SC-008): create-coupon, buy-pool, assign/revoke, and start-trial-for-
  another are refused for non-admins (`ForbiddenError`).
