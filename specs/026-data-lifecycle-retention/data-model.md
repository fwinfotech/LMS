# Data Model: Data Lifecycle & Retention

**Feature ID:** `026-data-lifecycle-retention`

> No new persisted tables. This feature is a *policy + sweep* over the existing feature-002 soft-delete
> convention. The policy is declared as code-level domain data (the single source of truth read by both
> the purge and the offboarding export); the only data it mutates is the `deleted_at` lifecycle on
> tables that already exist.

## Domain data (code-level, `domain/retention-policy.ts`)

### Value type — `RetentionClass`
`'tenant' | 'identity' | 'profile' | 'media' | 'authoring'` — the data classes whose windows are
applied independently (FR-004).

### Entity — `PurgeableTable`
| Field | Meaning |
|---|---|
| `table` | Physical table name; used only in allow-listed generated SQL — never user input |
| `dataClass` | The `RetentionClass` this table belongs to |
| `windowDays` | Days a soft-deleted (tombstoned) row survives before it is purge-eligible |

### `PURGEABLE_TABLES` (ordered leaf → root so a hard delete never trips an inbound FK)
| table | dataClass | windowDays |
|---|---|---|
| `media_asset` | media | 30 |
| `lesson` | authoring | 90 |
| `assessment` | authoring | 90 |
| `course` | authoring | 90 |
| `user_profile` | profile | 180 |
| `accounts` | identity | 180 |
| `departments` | tenant | 365 |
| `tenants` | tenant | 365 |

Identity/profile windows are the longest because they may be needed to answer a late data-subject
request before the window closes.

### `APPEND_ONLY_TABLES`
`['audit_log', 'consent_record']` — compliance-retained stores. Excluded from every purge plan in code
AND protected by the feature-002 DB triggers. The offboarding manifest counts them but never purges them.

### Pure functions
- `purgeCutoff(now, windowDays)` → the instant `now − windowDays`; rows tombstoned before it are eligible.
- `isPurgeEligible(deletedAt, now, windowDays)` → `deletedAt !== null && deletedAt < purgeCutoff(...)`.

## Reused persisted columns (feature 002)
Every purgeable table exposes `id` and `deleted_at` (`@map("deleted_at")`, indexed). Every owned table
carries `tenant_id`; the org root (`tenants`) is keyed on its own `id`. Append-only tables map to
`audit_log` / `consent_record` with UPDATE/DELETE-blocking triggers.

## Invariants
- **soft-removed-is-hidden-but-recoverable:** a non-null `deleted_at` hides a row from all reads while it
  remains physically present and restorable (owned by feature 002; this feature relies on it). (FR-001/002)
- **window-respected:** a row is purged only when `isPurgeEligible` is true for its class window;
  in-window and live rows are untouched. (FR-005/007 · INV-1)
- **dispose-at-most-once:** batched `FOR UPDATE SKIP LOCKED` selection means concurrent/overlapping/
  interrupted runs never double-process a candidate. (FR-006 · INV-1)
- **never-dispose-compliance-retained:** `APPEND_ONLY_TABLES` are skipped in code and blocked by DB
  triggers, so audit/consent survive any purge regardless of age. (FR-009/013 · INV-2)
- **erasure-preserves-audit:** personal-data erasure (feature 009 crypto-shred) and retention converge —
  neither path deletes audit/consent rows. (FR-010 · INV-2)

## Domain events
*(inferred)* This module does not currently emit outbox events; lifecycle actions are recorded through
the audit port instead (`retention.purged`, `tenant.offboarded`). Emitting `DataDisposed` /
`OrganizationOffboarded` via the outbox is a documented follow-up.

## Audit records (feature 025, append-only hash-chained)
- `retention.purged` — actor, resource `retention`, metadata `{ total, byClass: PurgeResult[] }`.
- `tenant.offboarded` — actor, tenant, resource `tenant`/`resourceId = tenantId`,
  metadata `{ manifest: Record<table, count> }`. No personal data in either.

## Indexes
Relies on the existing per-table `@@index([deletedAt])` from feature 002 to make the
`WHERE deleted_at < $1 ORDER BY deleted_at` candidate scan efficient. No new indexes added.
