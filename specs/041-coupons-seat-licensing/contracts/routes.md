# Contracts: Coupons & B2B Seat Licensing — REST routes

**Feature ID:** `041-coupons-seat-licensing`

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization and acting account from the authenticated principal (`@CurrentUser() user: Principal` →
`{ tenantId, accountId, role }`). OpenAPI tags: `coupons`, `seats`, `trials`. Admin-gated routes use
`PolicyService.canManageMembers` (org-admin), exactly as `BillingService.assertAdmin` does today;
learner-self routes use the 015 self-or-admin shape. Errors return machine-readable codes + correlation
IDs (Art. X); never stack traces. `@repo/api-client` is regenerated from the `@nestjs/swagger` output.

---

## Coupons

### Create a coupon (admin)
```
POST /v1/coupons
```
- **Auth:** org-admin (`canManageMembers`). **Idempotency-Key:** required (non-idempotent create).
- **Body:** `{ code, kind: 'percent'|'fixed', percentBps?, amountCents?, currency?, scope:
  'any'|'course'|'category', courseId?, categoryId?, expiresAt?, maxRedemptions?, maxPerLearner? }`
  (class-validator; `whitelist`/`forbidNonWhitelisted`).
- **Success:** `201 Created` with the `Coupon`.
- **Errors:** `403` non-admin (`ForbiddenError`); `409` duplicate `code` for the org
  (`CouponCodeTakenError`); `422` validation (e.g. `percent` without `percentBps`, `scope='course'`
  without `courseId`, both `percentBps` and `amountCents`).

### List coupons (admin)
```
GET /v1/coupons?active=&scope=&page=&pageSize=
```
- **Auth:** org-admin. **Success:** `200 OK` paginated `{ items: Coupon[], page, pageSize, total }`
  (standard pagination/filter/sort, Art. X). **Errors:** `403` non-admin.

### Apply a coupon to an open checkout (learner-self / admin-on-behalf)
```
POST /v1/billing/courses/{courseId}/checkout/coupon
```
- Applies (or replaces — no stacking, FR-005) a code on the learner's **open** course invoice, recomputes
  the amount due from the product price (never compounding), and returns the preview. Does **not** settle.
- **Auth:** the invoice's learner, or an admin on their behalf. **Body:** `{ code }`.
- **Success:** `200 OK` `CouponPreview`:
  ```json
  { "couponId": "...", "code": "SAVE15", "originalCents": 200000,
    "discountCents": 30000, "amountDueCents": 170000 }
  ```
  A fixed code exceeding the price clamps `amountDueCents` to `0` (FR-004).
- **Errors:** `404` no open invoice / unknown course (`NotFoundError`); `422` unknown/inactive code
  (`CouponNotFoundError`); `409` typed refusals with a machine-readable `reason`:
  `coupon_expired` (`CouponExpiredError`), `coupon_out_of_scope` (`CouponOutOfScopeError`),
  `coupon_redemption_exhausted` (`CouponExhaustedError`),
  `coupon_per_learner_cap_reached` (`CouponPerLearnerCapError`),
  `coupon_stacking_not_allowed` (`CouponStackingError`, when a body attempts to combine two codes).
  On any refusal the amount due is unchanged (SC-005).

> Settlement reuses **029's existing** `POST /v1/billing/pay`. When the open invoice carries a `couponId`,
> `BillingService.pay` records the single `CouponRedemption` (under the coupon row lock, INV-CAP) in the
> same exactly-once transaction; a `0`-amount discounted invoice settles with a `0` `BillingPayment`
> (D2) and grants entitlement normally. **No new settlement route is added.**

### Remove the applied coupon (learner-self / admin)
```
DELETE /v1/billing/courses/{courseId}/checkout/coupon
```
- Clears `couponId`/`discountCents` on the open invoice, restoring full price. **Success:** `200 OK`
  `CouponPreview` at full price. **Errors:** `404` no open invoice.

---

## Seat pools & assignments

### Buy a seat pool (admin)
```
POST /v1/seats/pools
```
- **Auth:** org-admin. **Idempotency-Key:** required. **Body:** `{ courseId, totalSeats, currency? }`.
  Opens & settles a `BillingInvoice` (kind `course`, amount `price * totalSeats`) and records the pool
  in one transaction (the pool's `purchasedInvoiceId`).
- **Success:** `201 Created` `SeatPoolView` `{ id, courseId, totalSeats, assignedSeats: 0,
  availableSeats }`.
- **Errors:** `403` non-admin; `404` no paid product for the course (`NotFoundError`); `422`
  `totalSeats <= 0`.

### List pools / read one (admin)
```
GET /v1/seats/pools?courseId=&page=&pageSize=
GET /v1/seats/pools/{poolId}
```
- **Auth:** org-admin. **Success:** `200 OK` paginated `SeatPoolView[]` / a single `SeatPoolView`
  (the always-reconciling `total = assigned + available`, SC-002). **Errors:** `403`; `404` unknown pool.

### Assign a seat (admin)
```
POST /v1/seats/pools/{poolId}/assignments
```
- **Auth:** org-admin. **Idempotency-Key:** required (and the operation is idempotent on
  `(tenant, pool, learner)`, FR-008/SC-003 — a repeat returns the same assignment, consumes no seat).
- **Body:** `{ learnerId }`. Under a pool-row `FOR UPDATE` lock: refuse if exhausted, else create the
  `assigned` assignment, grant access via `EnrollmentsService.enroll`, record the seat entitlement,
  increment `assignedSeats`, emit `SeatAssigned`.
- **Success:** `201 Created` `{ assignmentId, poolId, learnerId, courseId, status: 'assigned',
  availableSeats }`.
- **Errors:** `403` non-admin (`ForbiddenError`); `409` `pool_exhausted` (`SeatPoolExhaustedError`);
  `422`/`409` `learner_not_member` (`LearnerNotMemberError`, FR-018 — target is not an active account in
  the org); `404` unknown pool.

### Revoke a seat (admin)
```
DELETE /v1/seats/pools/{poolId}/assignments/{learnerId}
```
- **Auth:** org-admin. Flips the assignment to `revoked` (never deletes — FR-010), withdraws the
  seat-derived entitlement + enrollment access (`EnrollmentsService.withdraw`), **retains** the learner's
  `LessonCompletion`/progress, decrements `assignedSeats`, emits `SeatRevoked`. The freed seat is
  reassignable immediately (no cooldown).
- **Success:** `200 OK` `{ assignmentId, status: 'revoked', availableSeats }`.
- **Errors:** `403` non-admin; `404` no active assignment for that learner in the pool
  (`SeatAssignmentNotFoundError`).

---

## Trials

### Start a free trial (learner-self / admin-on-behalf)
```
POST /v1/trials
```
- **Auth:** the learner for themselves, or an admin on a learner's behalf (FR-015). **Idempotency-Key:**
  required (and idempotent on `(tenant, learner, course)` — at most one trial, SC-007).
- **Body:** `{ courseId, learnerId? }` (admins may name a learner). Grants temporary access via
  `EnrollmentsService.enroll`, sets `expiresAt = now + trialDays`, emits `TrialStarted`.
- **Success:** `201 Created` `{ trialId, courseId, status: 'active', startsAt, expiresAt }`.
- **Errors:** `403` learner starting a trial for another learner without admin
  (`ForbiddenError`); `409` `trial_already_used` (`TrialAlreadyExistsError`, second trial of the same
  offering); `404` no paid product for the course (a free course needs no trial); `422` validation.

### Read own active trials (learner-self)
```
GET /v1/trials/mine
```
- **Auth:** authenticated learner. **Success:** `200 OK` `Trial[]` for the learner (live `active`
  computed against `expiresAt > now`). **Errors:** `401`.

> **No auto-charge at trial end** (FR-012, spec Clarification): there is **no convert endpoint that bills a
> stored instrument**. Conversion is an explicit learner-initiated `POST /v1/billing/courses/{id}/checkout`
> + `POST /v1/billing/pay` (029). The trial's `status` flips to `converted` when the learner settles a paid
> invoice for the same course while the trial is active.

---

## Internal contracts (non-HTTP)

- **`SeatTrialEntitlementService.isEntitled(tenantId, accountId, courseId): Promise<boolean>`** —
  registered as a **second resolver** into the 008 `EntitlementRegistry` at `onModuleInit` (alongside
  `BillingEntitlementService`). Returns `true` for an active `SeatAssignment` or a live `Trial`
  (`status='active' AND expiresAt > now`) for the course. The registry is extended to allow **if any**
  resolver allows (FR-014, D7). Consumed in-process by 015's paywall; not exposed over HTTP.
- **`MemberLookup.isActiveMember(tenantId, accountId): Promise<boolean>`** — port over 006/008 (an active
  `Account` in the tenant) backing the FR-018 membership gate; no HTTP route.
- **`CourseCategoryLookup.categoryOf(tenantId, courseId): Promise<string | null>`** — port over 005/011
  catalog used to match `scope='category'` coupons; no HTTP route.
- **Outbox events (Art. XIV):** `CouponRedeemed`, `SeatAssigned`, `SeatRevoked`, `TrialStarted`,
  `TrialLapsed` via `appendToOutbox` in the owning transaction; single-owner subscribers attach as they
  ship.
- **Scheduler job (Art. VII):** the `scheduler`-mode worker sweeps `Trial WHERE status='active' AND
  expiresAt <= now` with `FOR UPDATE SKIP LOCKED` (the retention-module pattern), flips them to `lapsed`,
  and emits `TrialLapsed`. Idempotent and retry-safe; access correctness does **not** depend on it (D9).
- **Config:** `TRIAL_DEFAULT_DAYS` (trial window length); `currency` default `INR`.

## Deferred (not in this release)

- A convert/auto-renew endpoint that charges a stored instrument (explicitly excluded, FR-012).
- Coupon stacking / multi-code campaigns (FR-005).
- Course-/category-scoped coupons against multi-course **plan** purchases (plans match `scope='any'` only).
- Seat-pool top-up/resize and term-limited (expiring) pools.
- A BullMQ delayed job fired exactly at `expiresAt` (the scheduler sweep covers lapse today).
