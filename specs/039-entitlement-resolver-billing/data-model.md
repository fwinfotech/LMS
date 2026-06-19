# Data Model: Paid Entitlement Resolver

**Feature ID:** `039-entitlement-resolver-billing`

This slice adds **two tables** (`entitlement`, `seat_grant`) and **one enum value** to the existing
`enrollment.status` (`access_suspended`). The resolution decision and the live/grace rules are value
objects, not persisted rows. Money state (products, plans, subscriptions, invoices, payments, refunds)
stays owned by 029.

## Entities (persisted)

### Entitlement
An account's explicit, revocable right to access one paid course within one organization, derived from one
source. An account may hold more than one entitlement to the same course (one per source).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) — shared with the source and the course (FR-010) |
| `accountId` | UUID | the account the entitlement is held by |
| `courseId` | UUID | the paid resource the entitlement covers |
| `sourceKind` | enum string `purchase` \| `subscription` \| `seat` | the reason the entitlement exists (FR-002) |
| `sourceRef` | UUID | the backing source row — a `billing_invoice.id` (purchase), `billing_subscription.id`, or `seat_grant.id` |
| `state` | enum string `live` \| `revoked` | lifecycle state (default `live` on grant) |
| `grantedAt` | timestamp (UTC) | when the source became valid; immutable |
| `revokedAt` | timestamp (UTC) \| null | when the source ceased to be valid |
| `revokeReason` | string \| null | `refund` \| `subscription_expired` \| `subscription_canceled` \| `seat_revoked` (audit/observability only) |

No `deletedAt` — revocation is a state flip, not a soft delete; the row is retained as the lifecycle record.

### SeatGrant
An organization-held seat assignment (P4). The seat-**block purchase** flow is owned by 029 and out of scope
here; this models the assignment of one seat to a learner via the administrative path.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key; also the `sourceRef` of the `seat` entitlement it backs |
| `tenantId` | UUID | organization scope (Art. IV) |
| `accountId` | UUID | the learner occupying the seat |
| `courseId` | UUID | the covered course (a plan-scoped seat fans out to the plan's `courseIds`) |
| `assignedBy` | UUID | the admin principal who assigned the seat (audit attribution, FR-012) |
| `state` | enum string `assigned` \| `released` | a released seat revokes its entitlement |
| `assignedAt` | timestamp (UTC) | when the seat was assigned; immutable |
| `releasedAt` | timestamp (UTC) \| null | when the seat was released |

### Enrollment (extended — owned by 015)
Only the new status value is added by this slice; the rest of the `enrollment` aggregate is owned by 015.

| Field | Type | Notes |
|---|---|---|
| `status` | enum string `active` \| `withdrawn` \| `access_suspended` | **new value** `access_suspended` (FR-013) — set when the last covering entitlement is revoked; restored to `active` on re-grant. Withdrawal stays a separate explicit action. |

## Value objects

- **EntitlementSource** — `{ kind: 'purchase' | 'subscription' | 'seat', ref: string }`. Each kind has its
  own validity condition (a settled course invoice; an active, unexpired subscription whose plan covers the
  course; an assigned seat). Holding any one live source is sufficient to grant (FR-002).
- **GraceWindow** — non-negative hours, default `0`. Resolved by the pure rule:

  ```
  resolveGraceWindow(envHours?) = max(0, envHours ?? 0)
  ```

  from `ENTITLEMENT_GRACE_WINDOW_HOURS` (optional env, validated in `envSchema`). A subscription
  entitlement is live until `currentPeriodEnd + graceWindow`; default 0 closes access at period end
  (fail-closed, FR-014).

## Read models / decision object

- **EntitlementDecision** — the in-process result of the resolver; never persisted:

  ```ts
  type EntitlementReason = 'entitlement_required'; // set only when !allowed
  interface EntitlementDecision {
    allowed: boolean;
    reason?: EntitlementReason; // present only on a "no entitlement" refusal
  }
  ```

  `EntitlementResolverService.isAllowed(tenantId, accountId, courseId)` returns `true` when the course is
  free (no active `BillingProduct`) or any live entitlement covers it; consumers (015 enrollment, content
  access) treat `false` as a refusal and surface `ENTITLEMENT_REQUIRED`.

## Invariants

- **At-most-one entitlement per source** — `@@unique(tenantId, accountId, courseId, sourceKind, sourceRef)`;
  a duplicate grant raises P2002 which the repository swallows as an idempotent no-op (no duplicate row, no
  duplicate `EntitlementGranted`) (FR-004, SC-005).
- **Exactly-once grant/revoke transition** — grant flips nothing→`live` once; revoke flips `live`→`revoked`
  once; a re-fire on the already-target state is a no-op and emits no second event (FR-004/005, SC-005).
- **Any live source covers** — access is open while at least one entitlement for `(tenant, account, course)`
  is `live`, and closed only when none remain (FR-006, SC-004).
- **Free is never constrained** — a course with no active `BillingProduct` resolves `allow` without
  consulting any entitlement (FR-003, SC-006).
- **Revocation closes access but preserves the enrollment** — on last-source revocation the enrollment goes
  `access_suspended` (not `withdrawn`); a later re-grant restores `active` (FR-013).
- **Subscription liveness honors the grace window** — a subscription entitlement is live until
  `currentPeriodEnd + graceWindow` (default 0 = period end); past that it is revoked and the resolver never
  serves it as live (FR-014).
- **Tenant isolation** — every read/write filters by `tenantId`; an entitlement, its source, and its course
  always share one organization; a source in one org never grants in another (FR-010, SC-007).
- **No money state** — this feature stores no prices, products, subscriptions, invoices, payments, or
  refunds; it reads 029's state and reacts to 029's signals only (FR-011).
- **Resolver supersedes the interim derived allow** — once registered, the prior default-allow/derived
  fallback grants zero paid resources (FR-007, SC-008).

## Domain events

- **EntitlementGranted** — appended to the 003 transactional outbox in the same tx as the grant insert, on
  first grant only. Payload: `{ accountId, courseId, sourceKind }` (no PII). Single owner (this feature);
  consumed downstream by access/notifications/progress.
- **EntitlementRevoked** — appended in the same tx as the revoke flip, on first revoke only. Payload:
  `{ accountId, courseId, sourceKind, reason }` (no PII). Single owner; consumed downstream (e.g. an
  "access ended" notification).

## Prisma model

```prisma
/// An account's explicit, revocable entitlement to a paid course (039). One per (tenant, account, course,
/// source). Granted on payment/subscription/seat becoming valid; revoked on refund/expiry/cancellation/
/// seat release. Supersedes 029's derived live entitlement check; backs the 008 ENTITLEMENT port.
model Entitlement {
  id           String    @id @default(uuid(7)) @db.Uuid
  tenantId     String    @map("tenant_id") @db.Uuid
  accountId    String    @map("account_id") @db.Uuid
  courseId     String    @map("course_id") @db.Uuid
  sourceKind   String    @map("source_kind") // purchase | subscription | seat
  sourceRef    String    @map("source_ref") @db.Uuid
  state        String    @default("live") // live | revoked
  grantedAt    DateTime  @default(now()) @map("granted_at")
  revokedAt    DateTime? @map("revoked_at")
  revokeReason String?   @map("revoke_reason")

  @@unique([tenantId, accountId, courseId, sourceKind, sourceRef])
  @@index([tenantId, accountId, courseId, state])
  @@map("entitlement")
}

/// An organization seat assigned to a learner (039, P4 thin slice). Backs a `seat` entitlement while
/// assigned; the B2B seat-block PURCHASE flow is owned by 029 (out of scope here).
model SeatGrant {
  id         String    @id @default(uuid(7)) @db.Uuid
  tenantId   String    @map("tenant_id") @db.Uuid
  accountId  String    @map("account_id") @db.Uuid
  courseId   String    @map("course_id") @db.Uuid
  assignedBy String    @map("assigned_by") @db.Uuid
  state      String    @default("assigned") // assigned | released
  assignedAt DateTime  @default(now()) @map("assigned_at")
  releasedAt DateTime? @map("released_at")

  @@index([tenantId, accountId, courseId])
  @@map("seat_grant")
}

// Enrollment (015) gains the `access_suspended` status value — no schema change beyond the documented
// string union; `enrollment.status` already stores arbitrary strings (active | withdrawn |
// access_suspended).
```

## Indexes

- `@@unique([tenantId, accountId, courseId, sourceKind, sourceRef])` — enforces at-most-once per source and
  powers the idempotent grant (D3).
- `@@index([tenantId, accountId, courseId, state])` — powers the hot resolution read ("any live source for
  this account+course") and the multi-source combinator (FR-006).
- `@@index([tenantId, accountId, courseId])` on `seat_grant` — powers seat lookup on assign/revoke and the
  per-learner seat list.

## Migration

- Adds the `entitlement` and `seat_grant` tables. No append-only triggers on these tables (an entitlement is
  a mutable lifecycle record, not the audit log — the tamper-evident trail is the hash-chained
  `AuditRecord` written on grant/revoke/seat actions, FR-012). The `access_suspended` enrollment status is a
  string-union widening, requiring no DDL beyond documentation. The outbox table is reused from 003. The
  migration lives in `packages/database/prisma/migrations` alongside 015/029.
