# Implementation Plan: Paid Entitlement Resolver

**Feature ID:** `039-entitlement-resolver-billing`
**Inputs:** `speckit-prompts/039-entitlement-resolver-billing/plan.md` · spec: `specs/039-entitlement-resolver-billing/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(No UI in this slice — the "no
  entitlement" refusal is rendered by the existing 403 error envelope; learner checkout/admin seat surfaces
  consume it later in 030/seat-admin.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`;
  `@repo/shared-kernel` (`Clock`, `IdGenerator`, `AuditRecordPort`, typed errors
  `ForbiddenError`/`NotFoundError`/`ConflictError`); `@repo/jobs` (transactional outbox via
  `appendToOutbox`); reuses 008's `EntitlementRegistry` (`auth/application/entitlement.registry.ts`) and
  the `ENTITLEMENT` port token (`auth/auth.tokens.ts`, `EntitlementPort` in `auth/domain/ports.ts`)
  consulted by `EnrollmentsService` (015); **extends 029** `BillingModule` (`BillingService.pay`,
  `BillingEntitlementService`, models `BillingProduct`/`BillingPlan`/`BillingSubscription`/
  `BillingInvoice`/`BillingPayment`); marks `Enrollment` (015) access-suspended via a new
  `EnrollmentAccessPort`; configuration via the zod `envSchema` (`apps/api/src/config/env.schema.ts`) +
  `AppConfigService`.
- **Storage:** PostgreSQL — one new model `Entitlement` (the explicit, revocable grant; tenant-aware
  unique `(tenant_id, account_id, course_id, source_kind, source_ref)` and read index
  `(tenant_id, account_id, course_id, state)`) and one new model `SeatGrant` (the administrative
  seat-grant source; index `(tenant_id, account_id, course_id)`). One new enum-ish column on
  `Enrollment`: `status` gains `access_suspended` (015). Outbox table reused from 003 for
  `EntitlementGranted`/`EntitlementRevoked`. No raw SQL — grant/revoke ride Prisma transactions with the
  outbox append in the same tx.
- **Testing:** Vitest — unit (the pure `isLive(entitlement, now, graceWindow)` rule across
  purchase/subscription/seat; multi-source "any live source covers" combinator; `resolveGraceWindow`),
  integration (`entitlement.integration.test.ts`: payment-settle grants exactly once and the resolver
  flips to allow; refund revokes the refunded resource only; subscription expiry revokes at period end +
  grace; seat assign/revoke; enrollment access-suspend on last-source revocation + auto-restore on
  re-grant), invariants-gate (`entitlement.invariant.test.ts`: a revoked source never grants;
  exactly-one grant/revoke transition under duplicate signals; cross-tenant isolation; free resource never
  constrained; resolver-present suppresses the 029 interim derived allow). Contract coverage via the
  shared OpenAPI emit (seat-grant admin routes).
- **Target Platform:** api (NestJS — a new capability module `modules/entitlement` that supplies the
  `ENTITLEMENT` provider, extends `modules/billing`, and touches `modules/enrollments`).
- **Project Type:** SpecKit "Web application" structure; this slice touches `apps/api` only (+ a
  `packages/database` migration for the two models and the enrollment-status value). No frontend.
- **Performance Goals:** entitlement resolution p95 < 50 ms (one tenant-scoped indexed read of live
  entitlements for `(account, course)`, no positive cache); grant/revoke acknowledged p95 < 300 ms;
  access answer flips to allow/deny immediately on the grant/revoke commit (SC-002/SC-003).
- **Constraints:** tenant isolation (IV) on every entitlement/seat query and on the grant/revoke path —
  an entitlement, its source, and its resource always share one `tenant_id` (FR-010, SC-007); the
  resolver answers from **live entitlement state with no positive caching** (Clarification — any
  read-through optimization MUST be invalidated on the grant/revoke transition); resource-scoped authz in
  the application layer (V) — seat assign/revoke gated to org admins via `PolicyService.canManageMembers`;
  this feature contains **no pricing/checkout/settlement/refund logic** (FR-011) — money stays in 029;
  grant/revoke are **exactly-once per source transition** (FR-004/FR-005) via a unique index +
  swallowed-P2002 and an idempotent state machine; transitions announced via the 003 outbox, single-owner
  (FR-009, Art. XIV); typed errors 403 (`ENTITLEMENT_REQUIRED` "no entitlement", distinct from
  not-enrolled/not-authorized) / 404 (unknown seat or course) / 409 (no seats available) / 422
  (validation); `Idempotency-Key` on the seat-assign POST; `/v1`; localized refusal message (Art. XV);
  sensitive actions (grant/revoke/seat-assign/seat-revoke) write append-only hash-chained `AuditRecord`s
  (Art. II/IX); configurable grace window, default 0 (FR-014). No net-new PII beyond 029/015, so no extra
  consent gate.
- **Scale/Scope:** tens of thousands of entitlements per organization over time; high-read resolution on
  the enroll/content-access path; grants/revokes are event-driven (payment settle, refund, subscription
  expiry sweep, seat admin) and low-volume relative to reads.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. The lifecycle rules live in the domain
      (`Entitlement` aggregate with `grant`/`revoke`, the pure `isLive`/`anyLiveSource` combinators, the
      `resolveGraceWindow` rule), not in a controller; the use case (`EntitlementResolverService`,
      `EntitlementGrantService`) is pure (no HTTP/SQL/Redis); every query carries `tenant_id` (IV);
      seat authz stays in the application layer (V); grant/revoke append `EntitlementGranted`/
      `EntitlementRevoked` to the 003 outbox, single-owner (VII/XIV); this module **fills** 008's
      `ENTITLEMENT` port via the `EntitlementRegistry` rather than letting 015 depend on billing
      (XII — dependencies point inward; no call-site change at enrollment, FR-007); typed errors + stable
      codes + localized message (X/XV); strict TS, no `any` (XVII); sensitive actions audited (II/IX).
- [x] Gate 2 (post-design): re-checked. The single decision point (`EntitlementResolverService`, bound to
      the `ENTITLEMENT` token and registered into the 008 `EntitlementRegistry`, replacing 029's interim
      `BillingEntitlementService` derived check) is consulted by enrollment (015) and content access with
      no call-site change (FR-007, SC-008). The grant/revoke state machine is idempotent and emits exactly
      one transition per source change (FR-004/005/009, SC-005). Deviations are scope choices, not
      violations, and are listed in Complexity Tracking: the grace-window/expiry sweep reuses an in-process
      scheduled compaction rather than a new BullMQ queue; the seat-grant **purchase** flow is deferred to
      029 (only the admin seat-grant path ships, per the spec's P4 scope note); the refund signal consumes
      029's refund line items (a thin `RefundReportPort`) since 029 has not yet built refunds.

## Design notes

- **data-model.md:** new aggregate `Entitlement` (id, tenantId, accountId, courseId, sourceKind
  `purchase|subscription|seat`, sourceRef, state `live|revoked`, grantedAt, revokedAt, reason); new entity
  `SeatGrant` (org seat allocation assigned to a learner); value objects `EntitlementSource`,
  `GraceWindow` (default 0), and the read model `EntitlementDecision` (`{ allowed, reason? }`). Invariants:
  exactly one entitlement per `(tenant, account, course, sourceKind, sourceRef)` (DB unique +
  P2002→idempotent no-op); grant/revoke are monotonic per source (idempotent re-fire); access open while
  **any** live source covers the course, closed when none remain (FR-006); tenant isolation on every
  row (FR-010). Events: `EntitlementGranted`/`EntitlementRevoked` via the 003 outbox in the grant/revoke
  tx, single owner. Migration adds two tables + the `access_suspended` enrollment status value.
- **contracts/:** REST routes under `/v1` — seat administration only:
  `POST /v1/entitlements/seats/{courseOrPlan}/assign` (admin assigns a seat to a learner, idempotent via
  `Idempotency-Key`, grants an entitlement) and `DELETE /v1/entitlements/seats/{seatGrantId}` (admin
  revokes). Typed errors 403 / 404 / 409 (no seats available) / 422. The **resolution** decision is an
  internal port (no public HTTP route) — `EntitlementResolverService` backs the 008 `ENTITLEMENT` port
  consulted by 015. Internal contracts: the `RefundReportPort` (029→this), the
  `SubscriptionLifecyclePort`/expiry sweep, the `EnrollmentAccessPort` (this→015), the
  `ENTITLEMENT_GRACE_WINDOW_HOURS` env var, and the `EntitlementGranted`/`EntitlementRevoked` events.
  OpenAPI 3.1; `@repo/api-client` regenerated for the seat routes.
- **application:** `EntitlementResolverService.isAllowed(tenantId, accountId, courseId)` — free course
  (no active `BillingProduct`) ⇒ allow; else true iff **any** live `Entitlement` covers the course
  (FR-001/002/003/006). `EntitlementGrantService` owns the lifecycle: `grantFromPurchase` (called on
  `BillingService.pay` first-settle), `grantFromSubscription`, `assignSeat`/`revokeSeat`,
  `revokeForRefundedResources` (consumes 029 refund line items, FR-015), `revokeExpiredSubscriptions`
  (period-end + grace sweep, FR-014). Each grant/revoke is idempotent and emits exactly one event; on the
  last-source revocation it calls `EnrollmentAccessPort.suspend` (FR-013) and on re-grant `restore`. No
  HTTP/SQL/cache in the services.
- **infrastructure:** `PrismaEntitlementRepository` (idempotent `grant` in a tx + `appendToOutbox`
  `EntitlementGranted`, P2002 swallowed so no duplicate event; `revoke` flips state once +
  `EntitlementRevoked`), `PrismaSeatGrantRepository`, `PrismaCourseProductLookup` (tenant-scoped read of
  `BillingProduct.active` to decide free-vs-paid), `RefundReportAdapter` (reads 029's refund line items),
  `EnrollmentAccessAdapter` implementing 015's `EnrollmentAccessPort` (sets `access_suspended` / restores
  `active`). The module **rebinds** 008's `ENTITLEMENT` provider (and the `EntitlementRegistry.register`
  call) from 029's `BillingEntitlementService` to `EntitlementResolverService` so enrollment and content
  access defer to the real resolver (FR-007, SC-008). The expiry sweep runs via a `@nestjs/schedule`
  interval (no new BullMQ queue) inside a `SKIP LOCKED`-style tenant-safe batch.
- **presentation:** thin `EntitlementSeatController` under `JwtAuthGuard`; principal supplies tenant;
  seat assign/revoke gated to admins; `Idempotency-Key` on the assign POST. The enrollment 403 is re-coded
  from `EntitlementDeniedError` to the distinct `ENTITLEMENT_REQUIRED` code at the port boundary (no
  controller change in 015).
- **frontend:** none in this slice. The "no entitlement" 403 envelope (stable code + localized message) is
  what the learner checkout (030) and a future seat-admin surface render; no screen is built here.
- **observability:** grant/revoke and resolution inherit the platform correlation-id logging;
  `EntitlementGranted`/`EntitlementRevoked` carry `{ accountId, courseId, sourceKind }` (no PII); a counter
  on revocations that suspend an enrollment surfaces "bill-then-leak" regressions. SLO: resolution p95 and
  grant→allow latency.
- **quickstart.md:** price a course (029), settle a payment and watch the resolver flip to allow and emit
  `EntitlementGranted`; re-send the settle signal (idempotent — one entitlement, one event); refund and
  watch revoke + enrollment access-suspend; add a second covering source and prove access stays open while
  any one is live; assign/revoke a seat; prove a free course is never constrained and cross-tenant
  isolation holds.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Explicit `Entitlement` table replaces 029's *derived* live check (`BillingEntitlementService.isEntitled`) | The spec's whole point is an explicit, revocable grant with a granted/revoked **lifecycle** and a transition signal (FR-004/005/009) that a derived read cannot provide; access must flip on a recorded transition, not be recomputed implicitly | Keeping the derived check leaves "no explicit record, no lifecycle, no signal, no seat path" — exactly the gap this slice closes; the derived path is superseded, not extended |
| Refund signal consumes a thin `RefundReportPort` over 029's refund line items rather than this feature owning refunds | FR-011/FR-015 fix refunds (and their line items) as 029-owned; this feature only reacts to a refund report | Implementing refund logic here would duplicate 029's money path and violate FR-011 |
| Subscription expiry handled by a `@nestjs/schedule` interval sweep, not a new BullMQ queue | The platform has no billing queue wired (029 plan); a periodic tenant-safe sweep over `currentPeriodEnd + grace` is sufficient and idempotent (revoke is exactly-once) | A dedicated queue per expiry adds infra surface with no other consumer; the sweep can be promoted to a queue if volume demands |
| Configurable grace window via `ENTITLEMENT_GRACE_WINDOW_HOURS` (default 0 = immediate) rather than per-plan config | The Clarification fixes a single operator-configurable window, default 0 (fail-closed) | Per-plan grace adds a config aggregate with no current consumer; deferred |
| Only the **admin seat-grant** path ships; the B2B seat-block **purchase** flow is deferred to 029 | The spec's P4 scope note fixes exactly this split — seat source + grant/revoke lifecycle in scope, purchase flow out | Building the purchase flow here would pull pricing/checkout into this feature (FR-011) and exceed the thin P4 slice |
| Revocation sets enrollment `access_suspended` (preserves the record) instead of withdrawing | Clarification FR-013 — preserve learner progress/history; auto-restore on re-grant; withdrawal stays a separate explicit action | Withdrawing on revoke would destroy progress and force re-enrollment when access is restored |
| Resolution has no positive cache | Clarification — grants/revocations take effect immediately; any read-through cache MUST be invalidated on the transition | A TTL'd positive cache risks serving a revoked source as live (SC-003); deferred until read volume demands an invalidation-on-transition cache (Art. VIII) |
| Re-code 015's `EntitlementDeniedError` to a distinct `ENTITLEMENT_REQUIRED` code at the port, not a parallel enrollment path | 015 already consults the `ENTITLEMENT` port; rebinding it routes enrollment and content access through one resolver with no call-site change (FR-007) | A second enrollment code path would split the single decision point and risk divergence |
