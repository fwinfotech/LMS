# Phase 0 Research: Public Booking + Client Payment Collection (034)

The key design decisions actually taken in the shipped `apps/api/src/booking` module, each with the rationale and the alternative rejected. Grounded in [plan.md](./plan.md) and the merged code. No `NEEDS CLARIFICATION` remains.

Conventions discovered in the scaffold and reused (so we do not rediscover them):

- A `@Public()` controller pairs with a NON-request-scoped service over raw `@Inject(PRISMA)` (the billing/notification inbound-webhook precedent); the request-scoped `TenantPrismaService` MUST NOT be injected into a singleton.
- Inbound payment webhooks already exist for SaaS billing (`apps/api/src/billing/webhooks.{controller,service}.ts`): `@Public()` controller, HMAC over the raw body verified BEFORE any logic, map to org via a STORED ref (never client-asserted), exactly-once via a unique `ProcessedWebhookEvent` row, duplicate → caught P2002 no-op.
- Minting a 002 Meeting from a SINGLETON path is done directly in-tx via raw PRISMA + the EXPORTED singleton `JoinLinksService` (the `materialization.sweeper` precedent) — never the request-scoped `MeetingsService`.
- Typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; `AuditRecorder.KNOWN_ACTIONS` must spread the new registry or an emit throws "Unknown audit action". Secrets/PII are structurally excluded.
- Cross-feature seams are PORTS with a default mock adapter (015 `PAYMENT_PROCESSOR_PORT` + `MockRazorpayAdapter`); a sibling module re-provides the binding locally without editing the owning module's exports.

---

## R1 — Reuse the 015 BillingModule, or a new owned module? — NEW SIBLING MODULE

**Decision.** A NEW owned `BookingModule` (`apps/api/src/booking`), a **sibling of** `BillingModule`, not an extension of it. It REUSES `RbacModule`, `AuthModule`, `AuditModule`, `MeetingsModule`, and `BillingModule` via one-way imports only (`booking → { rbac, auth, audit, meetings, billing }`); none of those import `BookingModule`, so the graph stays acyclic. Registered in `app.module.ts`.

**Rationale.** Client→practitioner **collection** is a different money pipeline from org→VideoMeet **subscription** billing. Keeping it a distinct module with its own ledger (`BookingPayment`), its own exactly-once ledger (`ProcessedBookingWebhookEvent`), and its own webhook route/secret guarantees the two never cross (FR-007) while still reusing the proven RBAC/audit/meeting plumbing.

**Alternative rejected.** Extending `BillingModule` with booking endpoints — rejected: it would entangle the two ledgers and webhook pipelines, risk a SaaS webhook resolving a booking payment, and force editing the billing module's exports/wiring.

---

## R2 — The payment-processor port: re-bind the 015 mock, with a SEPARATE webhook secret

**Decision.** `BookingModule` re-provides the network-free `MockRazorpayAdapter` LOCALLY and binds `{ provide: PAYMENT_PROCESSOR_PORT, useExisting: MockRazorpayAdapter }` (so `BillingModule`'s exports are untouched — a DISTINCT instance). **Order CREATION** (`createOrder({ amountMinor, currency })`) reuses this shared adapter. Only the **webhook SECRET differs**: a dedicated `BookingWebhookSigner` (`payment-processor.binding.ts`) verifies the collection callback with the DISJOINT `BOOKING_PAYMENT_WEBHOOK_SECRET` via deterministic HMAC-SHA256 over the exact raw body bytes, fail-closed and constant-time (`timingSafeEqual`).

**Rationale.** The 015 mock-adapter precedent: going live is an operational swap behind the unchanged port with no interface change. A dedicated signer keyed to a separate secret means a SaaS webhook can never be replayed against the booking route (the secrets differ), satisfying the pipeline-isolation rule (FR-007) without touching the billing adapter.

**Alternative rejected.** Sharing `BillingModule`'s exported adapter/secret outright — rejected: a single shared secret would let one pipeline's signed webhook validate against the other's route; the collection pipeline must be cryptographically disjoint.

---

## R3 — Request-scope discipline: a SINGLETON public/webhook plane and a REQUEST-scoped admin plane

**Decision.** Two disjoint planes:
- **Public + webhook (`BookingPublicService`, `BookingWebhooksService`):** NON-request-scoped (`@Injectable()` singleton), raw `@Inject(PRISMA)`, NEVER `TenantPrismaService`. The org is resolved server-side from the path slug or the mapped payment. Meeting minting happens directly in-tx via `BookingMeetingMinter` (raw PRISMA + the exported `JoinLinksService`).
- **Admin (`BookingAdminService`):** `@Injectable({ scope: Scope.REQUEST })`, the request-scoped `TenantPrismaService` + a `RequestActor`, so a foreign `:orgId` or a row outside the org is NOT_FOUND by construction. It NEVER mints a meeting, so it never injects the request-scoped `MeetingsService` (the request-scope trap).

**Rationale.** A `@Public` route has no session and no tenant binding, so it must use raw PRISMA and resolve the org itself; injecting `TenantPrismaService` there would crash (no request context). The admin plane gets automatic tenant-scoping for free from `TenantPrismaService`. Confirmation/minting is always payment-driven or reserve-time on the singleton plane, so the admin plane never needs the meeting service.

**Alternative rejected.** A single shared service for both planes — rejected: it could not be both request-scoped (for admin tenant-scoping) and singleton (for the public/webhook paths) without hitting the request-scope trap.

---

## R4 — Exactly-once reservation under concurrency — `Booking.slotId @unique` + caught P2002

**Decision.** `Booking.slotId @unique` is the no-double-book primitive (FR-001). Two concurrent `reserve()`s race to INSERT the same `slotId`; exactly one wins, the loser raises Prisma `P2002` which `BookingPublicService.reserve` catches and maps to `409 SLOT_TAKEN`. `reserve()` is additionally idempotent on the client key via `@@unique([bookablePageId, idempotencyKey])` — a replay returns the existing booking (and its open order when still `PENDING_PAYMENT`). The slot's `status` is set to `BOOKED` in the same tx for listing coherence, but the DB-level uniqueness — not the status flag — is the guarantee.

**Rationale.** A database unique constraint is the only race-free single-winner mechanism under true concurrency; a read-then-write status check is a TOCTOU race. The same P2002-catch pattern is the repo's idempotency idiom.

**Alternative rejected.** Selecting the slot, checking `status = OPEN`, then updating — rejected: a check-then-act race admits a double-book between the read and the write. An advisory lock — rejected: heavier than a unique-constraint INSERT and unnecessary here.

---

## R5 — Exactly-once payment collection — a unique ledger row + a unique payment ref, both caught

**Decision.** The collection webhook applies effects inside ONE transaction that first inserts `ProcessedBookingWebhookEvent` (unique `(processor, eventId)`). On `PAYMENT_SUCCEEDED` it sets the `BookingPayment` PAID (writing `processorPaymentRef @unique`), confirms the booking, and mints the meeting — all in the same tx. A duplicate `(processor, eventId)` OR a duplicate `processorPaymentRef` raises P2002, the tx aborts, and the handler returns `{ received: true, applied: false }` (idempotent no-op). The pipeline is fail-closed: signature verified, then JSON-parsed, then Zod-validated (`.strict()` rejects extra fields), then mapped by `processorOrderRef` BEFORE any state change.

**Rationale.** Two independent unique constraints (the event-id ledger and the payment ref) give belt-and-suspenders exactly-once: the first stops a replayed event id; the second stops a re-sent distinct event carrying the same collected payment. In-tx apply means there is no window where the ledger row exists but the effect did not land (or vice versa). Mirrors the SaaS billing inbound precedent inverted onto a disjoint pipeline.

**Alternative rejected.** Best-effort/post-commit application or an in-memory dedupe set — rejected: a crash between commit and apply, or a process restart, would drop the dedupe state and double-effect.

---

## R6 — Server-authoritative fee policy — a PURE resolver, clock injected

**Decision.** `booking-fee.policy.ts` exposes `resolveBookingFee(input)` — a PURE function with NO I/O and NO internal clock read (`now` is passed in). A NO_SHOW always charges `noShowFeeMinor` (when > 0); a CANCEL charges `lateCancelFeeMinor` (when > 0) ONLY when `now >= slotStartsAt - lateCancelWindowMinutes` (the window boundary is inclusive); otherwise `{ kind: 'NONE', amountMinor: 0 }`. The admin service reads the page's fee fields, calls the resolver with `new Date()`, and on a chargeable verdict creates a SEPARATE `BookingPayment` (`NO_SHOW_FEE` / `LATE_CANCEL_FEE`) + a processor order. All money is minor-unit integers.

**Rationale.** Server-authoritative pricing (FR-006) means the client never asserts the fee. A pure, clock-injected resolver is deterministically unit-testable (`booking-fee.policy.test.ts` proves the three outcomes + the inclusive boundary) and keeps the policy decision separate from the I/O of charging.

**Alternative rejected.** Computing the fee inside the service with a direct `Date.now()` — rejected: not unit-testable without faking the system clock; mixing the decision with the side effect obscures the policy.

---

## R7 — The `@Public` guest precedent — display name only, org from the slug, never a client org id

**Decision.** A client books with a **display name only** (`clientName`), no account (the guest precedent, Article III); `clientContactRef` is an optional opaque label, never raw PII. The org is ALWAYS resolved from the path `:slug` → `BookablePage.organizationId`, NEVER from a client-supplied org id (FR-003/FR-005). A forged/unpublished slug resolves to nothing → `404 BOOKING_PAGE_NOT_FOUND`, indistinguishable from a real-but-unpublished page (no existence leak). The webhook resolves the org from the mapped `BookingPayment`, again never client-asserted.

**Rationale.** A public scheduling page must serve unauthenticated clients; trusting any client-supplied org id would be a tenant-isolation hole. Resolving the org from the stored page/payment is the only safe source.

**Alternative rejected.** Accepting an org id (or page id) directly in the request body — rejected: a client could enumerate/forge org ids; the slug→page→org chain is the single authoritative resolution.

---

## R8 — Default-deny authorization + HOST own-scope

**Decision.** The admin control plane is `@OrgScoped() + @RequirePermission('booking:read' | 'booking:manage')` (default-deny — a non-permitted caller is 403). Two NEW permissions: `booking:read` (Owner/Admin/Auditor + Host own-scope; NON-mutating, so AUDITOR holds it read-only and it is absent from `MUTATING_PERMISSIONS`) and `booking:manage` (Owner/Admin + Host own-scope; mutating but NOT MFA-gated — the `attendance:manage` / `lobby:admit` precedent). On top of RBAC, `BookingAdminService` narrows by OWN-SCOPE: a HOST only sees/mutates pages where `BookablePage.practitionerAccountId === actor.accountId` (org-wide roles see all); a foreign page → 404 (indistinguishable).

**Rationale.** Reuses the single authorization model (one role matrix, one guard chain). Modeling booking exactly on the `attendance:read/manage` precedent keeps the Auditor-read-only invariant and the Host own-scope behavior consistent across features; not MFA-gating `booking:manage` matches the operational (non-privileged) nature of publishing pages / charging fees.

**Alternative rejected.** A bespoke per-page ACL or a new privileged tier — rejected: it would fork the authorization model; the role matrix + own-scope filter already expresses "Host manages its own pages".

---

## R9 — Audit emission: typed PII-free `booking.*` constructors, in-tx

**Decision.** `booking-events.ts` provides typed PII-free constructors mirroring `billing-events.ts`; `BOOKING_ACTIONS` is added to `@repo/shared/src/audit.ts` (14 actions) and spread into `AuditRecorder.KNOWN_ACTIONS`. Every trust-relevant transition is audited: `page_published`, `page_unpublished`, `slots_opened`, `slots_closed`, `reserved`, `waitlisted`, `payment_collected`, `confirmed`, `cancelled`, `no_show_charged`, `late_cancel_charged`, `promoted`, `webhook_rejected`, `action_denied`. Audits join the same transaction as the state change (in-tx atomic emit). The actor is SYSTEM for the `@Public` client-driven + webhook-driven paths and ACCOUNT for the admin control plane. Events carry ids / outcomes / counts ONLY — never card data, never a PAN, never raw client PII beyond a display-name label (FR-008).

**Rationale.** Article XIV + FR-008: every state change goes to the live 009 hash-chained recorder; in-tx emit means there is no unaudited path. PII-free by construction satisfies the audit-PII-free generalized gate.

**Alternative rejected.** A separate booking audit table, or post-commit best-effort audit — rejected: no parallel audit store (009 owns integrity), and post-commit leaves an unaudited window on a crash.

---

## R10 — No-show / HELD-expiry sweeper: declared, descoped (flagged follow-up)

**Decision.** Three env keys exist (`BOOKING_PAYMENT_WEBHOOK_SECRET`, `BOOKING_FEE_SWEEP_ENABLED`, `BOOKING_DEFAULT_LATE_CANCEL_WINDOW_MIN`), and the `HELD` slot status + `REFUNDED` payment status are declared in the schema for a future automatic no-show / hold-expiry `@Cron` sweeper. The shipped flow charges no-show fees via an **explicit admin verdict** (`POST …/no-show`), not a sweeper; the sweeper is the flagged follow-up (`BOOKING_FEE_SWEEP_ENABLED` defaults false).

**Rationale.** The explicit admin no-show path delivers the FR-006 behavior deterministically tonight and is gate-green without a live clock dependency; the sweeper is an additive operational layer behind an env flag with no interface change (the repo's `@Cron`-disabled-under-test precedent).

**Alternative rejected.** Building the sweeper now — rejected by the plan's "explicit admin no-show ships first"; it adds time-dependent test surface for no behavioral gain at MVP.
