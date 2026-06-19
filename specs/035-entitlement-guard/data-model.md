# Data Model: Entitlement Guard (Fail-Closed for Paid Content)

**Feature ID:** `035-entitlement-guard`

This slice adds **one column** to an existing table and otherwise works entirely in the application/domain
layers. The decision object and policy are value objects, not persisted rows.

## Entities (persisted)

### Course (extended — owned by 011)
Only the access-requirement marking is added by this slice; the rest of the `course` aggregate is owned
by 011/courses.

| Field | Type | Notes |
|---|---|---|
| `accessRequirement` | enum string `free` \| `paid` | **new.** The minimal paid/free marking (Clarifications). Default `free`. Tenant-scoped via the existing `course.tenant_id`. 029 later enriches the semantics; the guard only reads it. |

No other column is added. No new table.

## Value objects

- **AccessRequirement** — `'free' | 'paid'`, default `'free'`. A `free` resource is never constrained by
  the guard, in either fallback mode (FR-002). Parsed/validated where 011 sets it (a course is marked
  `paid` by its owner/admin); the guard treats any unknown value defensively as `paid` (fail-closed).
- **FallbackPolicy** — `'allow' | 'deny'`. The configured behavior used **only when no real provider is
  present**. Resolved by the pure rule:

  ```
  resolveFallback(nodeEnv, override?) =
    override ?? (nodeEnv === 'production' ? 'deny' : 'allow')
  ```

  `override` comes from `ENTITLEMENT_FALLBACK_POLICY` (optional env, validated in `envSchema`). Production
  fails closed automatically; non-production allows; operator override wins in either direction (FR-003).

## Read models / decision object

- **EntitlementDecision** — the in-process result of the single decision point; never persisted:

  ```ts
  type EntitlementSource = 'provider' | 'fallback';
  type EntitlementReason = 'entitlement_unavailable'; // only set when !allowed
  interface EntitlementDecision {
    allowed: boolean;
    source: EntitlementSource;       // 'provider' when a real resolver answered; else 'fallback'
    reason?: EntitlementReason;      // present only on a deny-mode refusal
  }
  ```

  Consumers (015 enrollment, content access) treat `allowed === false` as a refusal and surface
  `EntitlementUnavailableError`; they never inspect `source` (it exists for the signal/observability).

## Invariants

- **Free is never constrained** — for `accessRequirement === 'free'` the decision is `allow` in both
  fallback modes and regardless of provider presence (FR-002, SC-001).
- **Deny mode never silently allows a paid resource** — with no provider and `FallbackPolicy = 'deny'`, a
  `paid` resource always yields `{ allowed: false, reason: 'entitlement_unavailable' }` (FR-004, SC-001).
- **Provider presence suppresses the fallback** — if the 008 `EntitlementRegistry` has a registered
  resolver, the guard defers entirely to it; no fallback branch runs and **zero** fallback-grant signals
  are emitted (FR-006, SC-002).
- **Exactly one signal per fallback grant** — when (and only when) the fallback *grants* a `paid`
  resource, exactly one `entitlement.fallback_grant` signal is emitted and the counter increments by one;
  deny refusals and provider-backed decisions emit none (FR-005, SC-003).
- **Tenant isolation** — every decision is scoped by `tenantId`; the course read filters by tenant, so a
  `paid` course in another org is "not found for this tenant" and is never granted (FR-007, SC-004).
- **No payment/pricing state** — the guard reads only the `free | paid` marking and delegates all real
  entitlement to the 029 resolver; it stores and computes no prices, products, or purchases (FR-008).
- **Distinct refusal code** — a deny-mode refusal carries the stable code `ENTITLEMENT_UNAVAILABLE`,
  distinguishable from not-enrolled (`404`) and not-authorized (`403 FORBIDDEN`) (SC-005).

## Domain events

- **None.** An entitlement decision is a read, not a state change; nothing is appended to the outbox. (The
  alarmable signal in §observability is a log/counter, not a domain event with a subscriber.)

## Prisma model (delta)

```prisma
model Course {
  // ... existing fields (id, tenantId, ownerId, slug, title, description, metadata,
  //     lifecycleState, publishedAt, version, createdAt, updatedAt, deletedAt) ...

  accessRequirement String @default("free") @map("access_requirement") // free | paid (035)

  // ... existing relations + indexes (@@unique([tenantId, slug]),
  //     @@index([tenantId, ownerId]), @@index([tenantId, lifecycleState])) ...
  @@map("course")
}
```

## Indexes

- **No new index.** The access-requirement is read by primary key together with the existing tenant-scoped
  course lookup (the same `where: { id, tenantId, deletedAt: null }` already used at enroll/access). The
  existing `@@index([tenantId, lifecycleState])` covers any future "list paid courses in org" query; add a
  dedicated index only if such a listing materializes (deferred).

## Migration

- Adds the `access_requirement` column to `course` with `DEFAULT 'free'` and `NOT NULL`, so all existing
  courses become `free` (no behavior change for existing free content). No data backfill needed. No
  append-only triggers (the column is mutable course metadata, not audit/consent). The migration lives in
  `packages/database/prisma/migrations` alongside 011's course migrations.
