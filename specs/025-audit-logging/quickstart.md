# Quickstart: Audit Logging

**Feature ID:** `025-audit-logging`

Demonstrates the append-only, hash-chained trail end-to-end: record sensitive actions, review the
redacted trail, verify integrity, and confirm the trail cannot be tampered with.

## Prerequisites
- Local Postgres reachable via `DATABASE_URL` (and `TEST_DATABASE_URL` for the invariant tests) — see
  the `local-postgres-db-tests` memory.
- Schema applied (`audit_log` + the 002 append-only trigger from `migrations-extra`).
- An authenticated org-admin (member-management capability) from 008 to call the review API.

## Run the slice
```bash
# from repo root
pnpm --filter @repo/database db:push          # apply schema + append-only trigger
pnpm --filter api build && pnpm --filter api start   # boots NestJS; AUDIT_RECORD bound to PrismaAuditAdapter
```

## 1. Generate sensitive actions
Perform a couple of in-catalogue actions so the trail fills (each records through the 001 audit-record
port into the hash chain):
```bash
# role change (008) and an enrollment (015) — both record audit entries
curl -X POST  $API/v1/admin/members/$USER_ID/role  -H "Authorization: Bearer $ADMIN" -H 'X-Org-Id: '$ORG -d '{"role":"instructor"}'
curl -X POST  $API/v1/courses/$COURSE_ID/enroll    -H "Authorization: Bearer $LEARNER" -H 'X-Org-Id: '$ORG
```

## 2. Review the trail (redacted, time-ordered)
```bash
curl $API/v1/audit -H "Authorization: Bearer $ADMIN" -H 'X-Org-Id: '$ORG
# → [{ id, action, actorId, resource, resourceId, createdAt }, ...]   # NOTE: no payload field (no PII)
curl "$API/v1/audit?action=role.changed"           -H "Authorization: Bearer $ADMIN" -H 'X-Org-Id: '$ORG
curl "$API/v1/audit?resource=enrollment"           -H "Authorization: Bearer $ADMIN" -H 'X-Org-Id: '$ORG
```
A non-admin caller receives `403`.

## 3. Verify chain integrity
```bash
curl $API/v1/audit/verify -H "Authorization: Bearer $ADMIN" -H 'X-Org-Id: '$ORG
# → { "valid": true, "count": <n> }
```

## 4. Confirm tamper-resistance (DB-level)
```sql
-- both are rejected by the 002 append-only trigger ("append-only")
UPDATE "audit_log" SET action = 'tampered' WHERE id = '<some-id>';
DELETE FROM "audit_log" WHERE id = '<some-id>';
```
If a row could be altered out-of-band, `GET /v1/audit/verify` would return `{ valid: false, ... }`
because the re-derived hash chain would diverge.

## Tests
```bash
pnpm test:invariants:gate     # includes audit-chain.invariant.test.ts:
                              #   - 3 records form a verifying chain { valid: true, count: 3 }
                              #   - UPDATE and DELETE on audit_log are rejected (append-only)
```
