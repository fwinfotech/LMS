# Tasks: Paid Entitlement Resolver

**Feature ID:** `039-entitlement-resolver-billing` · plan: `specs/039-entitlement-resolver-billing/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. All tasks unchecked — this slice is not yet built.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/entitlement` with domain/application/infrastructure/
  presentation folders and `entitlement.tokens.ts` (`ENTITLEMENT_REPOSITORY`, `SEAT_GRANT_REPOSITORY`,
  `COURSE_PRODUCT_LOOKUP`, `REFUND_REPORT_PORT`, `ENROLLMENT_ACCESS_PORT`). [ENTITLE-REAL]
- [ ] T002 [setup] Add optional `ENTITLEMENT_GRACE_WINDOW_HOURS` (non-negative integer, default `0`) to the
  zod `envSchema` in `apps/api/src/config/env.schema.ts` and expose it via `AppConfigService`. [ENTITLE-REAL]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `Entitlement` (id, tenantId, accountId, courseId, sourceKind,
  sourceRef, state default `live`, grantedAt, revokedAt?, revokeReason?) with
  `@@unique([tenantId, accountId, courseId, sourceKind, sourceRef])` and
  `@@index([tenantId, accountId, courseId, state])`, and `SeatGrant` (id, tenantId, accountId, courseId,
  assignedBy, state default `assigned`, assignedAt, releasedAt?) with
  `@@index([tenantId, accountId, courseId])` in `packages/database/prisma/schema.prisma`; generate the
  migration; update the test-harness TRUNCATE list to include `entitlement` and `seat_grant`. [ENTITLE-REAL]
- [ ] T011 [test] Invariant/schema test: the `(tenantId, accountId, courseId, sourceKind, sourceRef)` unique
  index rejects a duplicate grant (P2002) and cross-tenant reads of an entitlement return 0 —
  `entitlement.invariant.test.ts`. [ENTITLE-REAL]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value objects `EntitlementSource` (`{ kind: 'purchase'|'subscription'|'seat', ref }`),
  `GraceWindow` with `resolveGraceWindow(envHours?) = max(0, envHours ?? 0)`, and read model
  `EntitlementDecision` (`{ allowed: boolean, reason?: 'entitlement_required' }`) in
  `apps/api/src/modules/entitlement/domain/`. [ENTITLE-REAL]
- [ ] T021 [test] Unit: `resolveGraceWindow` clamps negatives/undefined to 0; `EntitlementDecision` shape —
  `apps/api/src/modules/entitlement/domain/grace-window.spec.ts`. [ENTITLE-REAL]
- [ ] T022 [domain] Pure rule `isLive(entitlement, now, graceWindow)` across purchase/subscription/seat
  (subscription live until `currentPeriodEnd + graceWindow`) and the multi-source combinator
  `anyLiveSource(entitlements, now, graceWindow)` ("any one live source covers") in
  `apps/api/src/modules/entitlement/domain/entitlement.rules.ts`. [ENTITLE-REAL]
- [ ] T023 [test] Unit: `isLive` per source kind (live/revoked, period-end + grace boundary) and
  `anyLiveSource` open-while-any-live / closed-when-none —
  `apps/api/src/modules/entitlement/domain/entitlement.rules.spec.ts`. [ENTITLE-REAL]
- [ ] T024 [domain] Ports `EntitlementRepository` (idempotent `grant`, `revoke`, `liveFor(tenant, account,
  course)`), `SeatGrantRepository`, `CourseProductLookup` (`hasActiveProduct(tenant, course)`),
  `RefundReportPort` (`{ purchaseRef, refundedCourseIds, full }`), `EnrollmentAccessPort` (`suspend`,
  `restore`), and typed errors `SeatGrantNotFoundError` (404), `NoSeatsAvailableError` (409),
  `EntitlementForbiddenError` (403) in `apps/api/src/modules/entitlement/domain/`. [ENTITLE-REAL]
- [ ] T025 [test] Unit: typed-error code/status mapping (`FORBIDDEN`/403, `NOT_FOUND`/404,
  `NO_SEATS_AVAILABLE`/409) — `apps/api/src/modules/entitlement/domain/errors.spec.ts`. [ENTITLE-REAL]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `EntitlementResolverService.isAllowed(tenantId, accountId, courseId)`: free course (no
  active `BillingProduct` via `CourseProductLookup`) ⇒ allow; else allow iff `anyLiveSource` over the
  tenant-scoped live entitlements (no positive cache); implements 008's `EntitlementPort` in
  `apps/api/src/modules/entitlement/application/entitlement-resolver.service.ts`. [ENTITLE-REAL]
- [ ] T031 [test] Unit (ports mocked): free ⇒ allow without consulting entitlements; paid with a live
  source ⇒ allow; paid with only revoked sources ⇒ deny —
  `apps/api/src/modules/entitlement/application/entitlement-resolver.service.spec.ts`. [ENTITLE-REAL]
- [ ] T032 [app] `EntitlementGrantService` lifecycle (Clock + IdGenerator injected): `grantFromPurchase`,
  `grantFromSubscription` (fan out to plan's covered courses), `assignSeat(actor, courseId, learnerId)` /
  `revokeSeat(actor, seatGrantId)`, `revokeForRefundedResources(tenantId, refund)` (partial = refunded
  courses only, full = all), `revokeExpiredSubscriptions(now)` sweep; each grant/revoke idempotent; on
  last-source revocation calls `EnrollmentAccessPort.suspend`, on re-grant `restore` in
  `apps/api/src/modules/entitlement/application/entitlement-grant.service.ts`. [ENTITLE-REAL]
- [ ] T033 [test] Unit (ports/clock mocked): grant idempotent (re-fire = no-op); partial vs full refund
  revocation scope; subscription sweep revokes past `currentPeriodEnd + grace`; last-source revoke calls
  `suspend`, re-grant calls `restore` —
  `apps/api/src/modules/entitlement/application/entitlement-grant.service.spec.ts`. [ENTITLE-REAL]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaEntitlementRepository`: `grant` inserts in a tx + `appendToOutbox`
  `EntitlementGranted` `{ accountId, courseId, sourceKind }`, swallow P2002 → idempotent no-op (no
  duplicate row/event); `revoke` flips `live`→`revoked` once + `appendToOutbox` `EntitlementRevoked`
  `{ accountId, courseId, sourceKind, reason }` (no second event on re-fire); `liveFor` tenant-scoped read
  in `apps/api/src/modules/entitlement/infrastructure/prisma-entitlement.repository.ts`. [ENTITLE-REAL]
- [ ] T041 [test] Integration against local Postgres: grant persists once + emits `EntitlementGranted` on
  first grant only; revoke flips once + emits `EntitlementRevoked` once; `liveFor` returns only live rows
  for the tenant — `entitlement.integration.test.ts`. [ENTITLE-REAL]
- [ ] T042 [infra] `PrismaSeatGrantRepository` (`assign`, `release`, `findById` tenant-scoped) in
  `apps/api/src/modules/entitlement/infrastructure/prisma-seat-grant.repository.ts`. [ENTITLE-REAL]
- [ ] T043 [test] Integration: seat assign creates a `seat_grant` + `seat` entitlement idempotently;
  release flips state and revokes the entitlement — folded into `entitlement.integration.test.ts`. [ENTITLE-REAL]
- [ ] T044 [infra] [P] `PrismaCourseProductLookup` — tenant-scoped read of `BillingProduct.active` to decide
  free-vs-paid in `apps/api/src/modules/entitlement/infrastructure/prisma-course-product.lookup.ts`. [ENTITLE-REAL]
- [ ] T045 [test] [P] Integration: a course with an active `BillingProduct` reads as paid, one without reads
  as free — folded into `entitlement.integration.test.ts`. [ENTITLE-REAL]
- [ ] T046 [infra] [P] `RefundReportAdapter` implementing `RefundReportPort` over 029's refund line items
  (`{ purchaseRef, refundedCourseIds, full }`) in
  `apps/api/src/modules/entitlement/infrastructure/refund-report.adapter.ts`. [ENTITLE-REAL]
- [ ] T047 [test] [P] Integration: adapter maps a partial refund to its refunded course ids and a full
  refund to `full: true` — folded into `entitlement.integration.test.ts`. [ENTITLE-REAL]
- [ ] T048 [infra] `EnrollmentAccessAdapter` implementing 015's `EnrollmentAccessPort`: `suspend` sets
  `enrollment.status = access_suspended`, `restore` sets `active`, tenant-scoped, in
  `apps/api/src/modules/entitlement/infrastructure/enrollment-access.adapter.ts`. [ENTITLE-REAL]
- [ ] T049 [test] Integration: last-source revoke sets the enrollment `access_suspended`; re-grant restores
  `active` (progress/record preserved) — folded into `entitlement.integration.test.ts`. [ENTITLE-REAL]
- [ ] T050 [infra] `SubscriptionExpirySweep` via `@nestjs/schedule` interval calling
  `revokeExpiredSubscriptions(clock.now())` in a tenant-safe batch in
  `apps/api/src/modules/entitlement/infrastructure/subscription-expiry.sweep.ts`. [ENTITLE-REAL]
- [ ] T051 [test] Integration: the sweep revokes a subscription entitlement past `currentPeriodEnd + grace`
  exactly once and leaves in-window ones live — folded into `entitlement.integration.test.ts`. [ENTITLE-REAL]
- [ ] T052 [infra] Audit emission: grant/revoke/seat-assign/seat-revoke each write an append-only
  hash-chained `AuditRecord` via `AuditRecordPort` (`entitlement.granted`/`entitlement.revoked`/
  `entitlement.seat.assigned`/`entitlement.seat.revoked`) attributable to the cause/acting principal,
  wired in the grant service path. [ENTITLE-REAL]
- [ ] T053 [test] Integration: each sensitive action appends one hash-chained `AuditRecord` with the right
  action code and actor — folded into `entitlement.integration.test.ts`. [ENTITLE-REAL]

## Phase 6 — Presentation
- [ ] T060 [api] `EntitlementSeatController` under `JwtAuthGuard` (principal supplies tenant; admin gate via
  `PolicyService.canManageMembers`): `POST /v1/entitlements/seats/:courseId/assign` (201, body
  `{ learnerId }`, required `Idempotency-Key`, returns
  `{ seatGrantId, courseId, learnerId, entitlementId, state }`) and
  `DELETE /v1/entitlements/seats/:seatGrantId` (204); typed errors 403/404/409/422; OpenAPI tag
  `entitlements` in `apps/api/src/modules/entitlement/presentation/entitlement-seat.controller.ts`. [ENTITLE-REAL]
- [ ] T061 [test] Contract coverage via the shared OpenAPI emit + integration driving assign (idempotent
  retry returns existing grant, no second event) and revoke (204 no-op on already-released) — folded into
  `entitlement.integration.test.ts`. [ENTITLE-REAL]

## Phase 7 — Wire & cross-module
- [ ] T070 [wire] `EntitlementModule` imports `AuthModule` + `BillingModule` (029) + `EnrollmentsModule`
  (015); provides the services and binds `ENTITLEMENT_REPOSITORY`/`SEAT_GRANT_REPOSITORY`/
  `COURSE_PRODUCT_LOOKUP`/`REFUND_REPORT_PORT`/`ENROLLMENT_ACCESS_PORT`; **rebinds** 008's `ENTITLEMENT`
  token and registers `EntitlementResolverService` into the 008 `EntitlementRegistry`, replacing 029's
  interim `BillingEntitlementService`, so enrollment (015) and content access defer to the real resolver
  with no call-site change (FR-007). [ENTITLE-REAL]
- [ ] T071 [wire] Hook `EntitlementGrantService.grantFromPurchase` into `BillingService.pay` first-settle
  and `grantFromSubscription` into subscription activation (029 → this); re-code 015's enrollment refusal
  to the distinct `ENTITLEMENT_REQUIRED` 403 code at the `ENTITLEMENT` port boundary (no controller change
  in 015); regenerate `@repo/api-client` for the seat routes and the re-coded enroll error. [ENTITLE-REAL]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 AT-MOST-ONCE-PER-SOURCE: a duplicate grant for the same `(tenant, account, course, sourceKind,
  sourceRef)` yields exactly 1 row and no duplicate `EntitlementGranted` (DB unique + swallowed P2002).
- [ ] INV-2 EXACTLY-ONCE-TRANSITION: grant flips nothing→`live` once and revoke flips `live`→`revoked` once;
  a re-fire on the target state is a no-op and emits no second event (FR-004/005, SC-005).
- [ ] INV-3 REVOKED-NEVER-GRANTS: a revoked source never contributes to an allow answer; resolution closes
  only when no live source remains (FR-005/006, SC-003/SC-004).
- [ ] INV-4 FREE-NEVER-CONSTRAINED: a course with no active `BillingProduct` resolves allow without
  consulting any entitlement (FR-003, SC-006).
- [ ] INV-5 TENANT-ISOLATION: every entitlement/seat read/write filters by `tenantId`; a source in one
  organization never grants access in another (FR-010, SC-007).
- [ ] INV-6 GRACE-FAIL-CLOSED: a subscription entitlement is live only until `currentPeriodEnd +
  graceWindow` (default 0 = period end); past that the resolver never serves it as live (FR-014).
- [ ] INV-7 ACCESS-SUSPEND-PRESERVES-ENROLLMENT: last-source revocation sets the enrollment
  `access_suspended` (not `withdrawn`) and a later re-grant restores `active` (FR-013).
- [ ] INV-8 RESOLVER-SUPERSEDES-DERIVED: once registered, the prior default-allow/derived fallback grants
  zero paid resources; the platform defers to this resolver for priced resources (FR-007, SC-008).
