# Quickstart: DPDP Erasure & Export Completeness

**Feature ID:** `037-dpdp-erasure-completeness`

Demonstrates the slice end-to-end: prove coverage is complete (and watch the gate fail when it is not),
fulfil an export and an erasure as background work, block an erasure with a legal hold and resume it on
lift, and confirm a completed erasure leaves the audit trail intact with the subject resolved to a stable
pseudonym.

## Prerequisites
- A running `apps/api` and `apps/worker` against local Postgres + Redis (see the run-full-stack-locally
  memory; the worker runs the outbox relay and the held-escalation sweep).
- Features 009 (consent/data-rights), 025 (audit), 026 (retention), 003 (jobs), 006 (tenancy), 008
  (auth) present (they are — this slice extends them).
- A registered subject (008) with personal data across several features (enroll them in a course, submit
  an assessment, etc.) so export/erasure has something to fan out over.
- A compliance/legal actor: an `org_admin` (or `super_admin`) for the org (008) to place/lift holds.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- data-rights-completeness
pnpm --filter @repo/api test -- legal-hold
# or run the whole gate (includes the completeness + erasure-preserves-audit invariants)
pnpm gate
```
The invariant suite (`apps/api/src/modules/data-rights-completeness/erasure-completeness.invariant.test.ts`)
runs in `test:invariants:gate`; the integration suites run against `TEST_DATABASE_URL` and are skipped
when no test DB is configured.

## Demo over HTTP
Authenticate; set `Authorization` (and `X-Org-Id` where required) as usual.

1. **Coverage is complete** — read the live report:
   ```
   GET /v1/data-rights/completeness
   → 200 { "ok": true, "covered": [ ...11 stores... ], "uncovered": [], "exempt": [], "orphanExemptions": [] }
   ```

2. **Break coverage** — in a scratch branch, remove one feature's provider/eraser registration (or add a
   new store to `PERSONAL_DATA_STORES` without registering it) and re-run the gate:
   ```bash
   pnpm test:invariants:gate
   → FAIL: erasure-completeness — uncovered store(s): ["calendar"] (no registered contributor+eraser, no exemption)
   ```
   The gate names the uncovered data and blocks the merge (SC-003). Revert the registration to restore green.

3. **Export fulfilled as background work** — request, then poll:
   ```
   POST /v1/data-rights/exports        → 202 { "id": "<exp>", "status": "pending" }
   # worker picks up data_rights.export_requested, fans out over every registered provider
   GET  /v1/data-rights/exports/<exp>  → 200 { "status": "completed", "result": { "sources": { "enrollments": ..., "submissions": ..., "consent_ledger": ..., ... } } }
   ```
   Every source is attributed by `storeKey`; nothing is omitted (SC-001).

4. **Place a legal hold** (as the compliance actor) and request an erasure — it suspends:
   ```
   POST /v1/legal-holds   Idempotency-Key: k1   { "subjectId": "<subj>", "reason": "Litigation CIV-2026-0042" }
   → 201 { "id": "<hold>", "active": true }

   POST /v1/data-rights/erasures   → 202 { "id": "<er>", "status": "held" }   # blocked, not carried out (SC-006)
   ```

5. **Lift the hold** — the suspended erasure resumes automatically (no new request):
   ```
   POST /v1/legal-holds/<hold>/lift   Idempotency-Key: k2
   → 200 { "active": false, "liftedAt": "...", "resumedErasureId": "<er>" }
   # worker now executes <er>
   GET  /v1/data-rights/erasures/<er> → 200 { "status": "completed" }
   ```

6. **Audit survives, subject is pseudonymized** — as an admin, read the audit trail and verify the chain:
   ```
   GET /v1/audit?resource=erasure
   → 200 [ ... { "action": "data_rights.erasure_completed", "actorId": "erased-subject-7f3a..." } ]   # pseudonym, not identity
   GET /v1/audit/verify
   → 200 { "ok": true }   # chain still verifies — no row deleted or rewritten (SC-005)
   ```

## Negative paths
- A non-compliance actor places/lifts a hold → `403` (`LegalHoldForbiddenError`).
- Placing a second active hold on the same subject → `409` (`LegalHoldAlreadyActiveError`).
- Lifting an already-lifted hold → `409` (`LegalHoldNotActiveError`).
- An **in-flight export** for a subject whose erasure then completes → the export is `cancelled` and its
  `result` scrubbed before the erasure is marked `completed`; `GET …/exports/<exp>` shows `cancelled`,
  no cleartext copy remains (FR-015, SC-002).
- A repeatedly-failing fulfilment → routed to the DLQ; `GET …/erasures/<er>` shows `status: "dead"`
  (set aside for operator attention, still observable to the requester — FR-007, SC-007).
- Re-running a completed erasure (worker retry) → no second export copy, no partial re-erase
  (once-per-subject `@@unique` + `status==='completed'` short-circuit — SC-004).
- A read/erasure under a different org returns nothing for the subject (tenant isolation — FR-012).

## Cross-module checks
- **Held-erasure escalation:** set `HELD_ERASURE_SLA_DAYS` low (e.g. `0`) in the worker, place a hold,
  request an erasure, and confirm the sweep writes `data_rights.erasure_hold_escalated` and notifies the
  operator without lifting the hold (FR-016).
- **026 retention coexistence:** the retention purge still skips `audit_log`/`consent_record`
  (`APPEND_ONLY_TABLES`); this slice's erasure never deletes them either — both reconcile via crypto-shred
  + pseudonym, not deletion.
