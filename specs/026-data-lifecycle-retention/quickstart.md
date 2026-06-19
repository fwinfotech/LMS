# Quickstart: Data Lifecycle & Retention

**Feature ID:** `026-data-lifecycle-retention`

Run and demo the slice end-to-end: define-by-policy windows, soft-remove + recover, scheduled purge
(at-most-once, audit survives), and organization offboarding (manifest + root soft-delete).

## Prerequisites
- Local Postgres reachable via `TEST_DATABASE_URL` / `DATABASE_URL` (see memory: local-postgres-db-tests).
- A `super_admin` access token (platform administrator) for purge/offboarding; any administrator for the
  policy view. Obtain via the feature-008 auth flow; send `Authorization: Bearer <token>`.

## 1. Run the API
```bash
pnpm --filter @repo/api build
pnpm --filter @repo/api start    # serves /v1 against Postgres
```

## 2. Review the active policy (administrator)
```bash
curl -s localhost:3000/v1/retention/policy -H "Authorization: Bearer $TOKEN" | jq
# → { purgeable: [{table:"media_asset",dataClass:"media",windowDays:30}, …],
#     neverPurged: ["audit_log","consent_record"] }
```

## 3. Soft-remove a record and watch it vanish (feature-002 convention)
Remove any soft-deletable record (e.g. a media asset or course). Setting `deleted_at` hides it from all
lists/searches/detail views immediately while it stays physically present — restorable by clearing
`deleted_at` within its window (FR-001/002).

## 4. Trigger the scheduled purge (platform administrator)
The purge runs off-peak on the scheduler tick; you can also invoke it directly. Only soft-deleted rows
whose tombstone is older than their class window are hard-deleted, in batches of 500 with
`FOR UPDATE SKIP LOCKED` (dispose-at-most-once):
```bash
curl -s -X POST localhost:3000/v1/retention/purge -H "Authorization: Bearer $TOKEN" | jq
# → { results: [{table:"media_asset",dataClass:"media",purged:1}, …], total: 1 }
```
A record still inside its window is left untouched; rerunning the purge purges only newly-eligible rows.
A `retention.purged` audit record is written. **The append-only `audit_log`/`consent_record` are never in
the plan and survive even when far past any window** (the core compliance reconciliation).

## 5. Offboard an organization (platform administrator)
```bash
curl -s -X POST localhost:3000/v1/retention/offboard/$TENANT_ID -H "Authorization: Bearer $TOKEN" | jq
# → { tenantId:"…", manifest:{ tenants:1, accounts:42, course:7, audit_log:130, consent_record:12, … } }
```
This produces a per-table count manifest across every store the org owns, then soft-deletes the org root
so its data enters the retention window. Audit/consent rows are deliberately retained for the legal
window; subject-level erasure stays owned by feature 009. A `tenant.offboarded` audit record carries the
manifest. Re-offboarding no-ops the already-deleted root.

## 6. Run the tests
```bash
# unit + integration
pnpm --filter @repo/api test
# safety invariants (window respected · append-only never purged & survives · non-admin denied)
pnpm test:invariants:gate
```

## What to observe
- A removed record disappears from views but is recoverable until its window elapses (FR-001/002).
- The purge disposes only past-window rows, at most once, and the audit trail survives (FR-005/006/013).
- Offboarding yields a complete manifest and soft-deletes the org root (FR-008/009).
- Non-administrators are refused purge/offboarding with a 403 (FR-011, Art. V).
