# Contracts: DPDP Erasure & Export Completeness — REST routes + internal contracts

**Feature ID:** `037-dpdp-erasure-completeness`

This slice is mostly **internal plumbing** over 009's existing data-rights routes: it generalizes
coverage, moves fulfilment to a worker, reconciles audit, and adds the legal hold. The existing
data-subject endpoints (`POST /v1/data-rights/exports`, `GET …/exports/{id}`,
`POST /v1/data-rights/erasures`, `GET …/erasures/{id}` — owned by 009's `DataRightsController`) are
**reused unchanged in signature**; their *behavior* changes (accept-then-fulfil-async, new observable
states). The net-new HTTP surface is the **legal-hold** management API and a **compliance completeness**
read. All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), derive the
organization from the principal, and tag `data-rights` / `legal-holds`.

## Existing data-subject routes (009) — behavior extended, signature unchanged

```
POST /v1/data-rights/exports        → 202 Accepted   (now: persist pending + emit outbox; worker fulfils)
GET  /v1/data-rights/exports/{id}   → 200            (status now includes cancelled | dead)
POST /v1/data-rights/erasures       → 202 Accepted   (now: held if subject under active hold; else outbox)
GET  /v1/data-rights/erasures/{id}  → 200            (status now includes held | dead)
```

- `GET …/erasures/{id}` response gains `status` values `held` (suspended under a legal hold) and `dead`
  (set aside for operator attention — DLQ), so the requester sees the held/dead state (FR-007, FR-010,
  D10). `GET …/exports/{id}` gains `cancelled` (cancelled by an incoming erasure, FR-015) and `dead`.
- `POST …/erasures` for a subject under an active hold returns `202 Accepted` with `status: "held"`
  (the request is recorded and suspended, never silently dropped — FR-010).
- No `Idempotency-Key` required: erasure is once-per-subject (`@@unique(tenant_id, subject_id)`) and
  export reuses the in-flight request (existing 009 behavior, D5).

## Place a legal hold *(new)*

```
POST /v1/legal-holds
```

Places a legal/litigation hold on a subject, blocking erasure until explicitly lifted (FR-010, FR-016).

- **Auth:** org-scoped compliance/legal authority only (`PolicyService` — `org_admin`+ in the org, or
  `super_admin`). A non-authorized actor → `403`.
- **Idempotency-Key:** required (non-idempotent POST domain action, Art. X). A repeat with the same key
  is a no-op returning the existing hold.
- **Request body:**

```json
{ "subjectId": "<uuid>", "reason": "Litigation ref CIV-2026-0042" }
```

- **Success:** `201 Created`:

```json
{ "id": "<uuid>", "subjectId": "<uuid>", "reason": "...", "placedAt": "2026-06-20T...Z", "active": true }
```

- **Errors:**
  - `403 Forbidden` — actor lacks org-scoped compliance authority (`LegalHoldForbiddenError`).
  - `409 Conflict` — an active hold already exists for the subject (`LegalHoldAlreadyActiveError`).
  - `422 Unprocessable Entity` — missing/blank `subjectId` or `reason`.

## Lift a legal hold *(new)*

```
POST /v1/legal-holds/{id}/lift
```

Lifts an active hold; any erasure suspended (`held`) by it is automatically resumed (FR-011), with no new
request from the subject.

- **Auth:** org-scoped compliance/legal authority only → else `403`.
- **Idempotency-Key:** required.
- **Request body:** none (or `{ "note": "..." }`).
- **Success:** `200 OK` with the lifted hold (`active: false`, `liftedAt`, `liftedById`) and a
  `resumedErasureId?` when a held erasure was re-enqueued.
- **Errors:**
  - `403 Forbidden` — not authorized.
  - `409 Conflict` — the hold is already lifted (`LegalHoldNotActiveError`).
  - `404 Not Found` — no such hold in this org.

## List legal holds *(new)*

```
GET /v1/legal-holds?subjectId=&active=&page=&pageSize=
```

Compliance read of holds in the org (paginated/filterable per Art. X).

- **Auth:** org-scoped compliance authority → else `403`.
- **Success:** `200 OK` with a paginated list of holds (no PII beyond subject id + reason).

## Compliance completeness report *(new, read-only)*

```
GET /v1/data-rights/completeness
```

Returns the live `CompletenessReport` — which personal-data stores are covered, uncovered, exempt, or
have orphan exemptions — for the compliance dashboard (FR-002, FR-014, SC-003). The same check runs in
`test:invariants:gate` and as a startup assertion; this route exposes it for operators.

- **Auth:** org-scoped compliance authority → else `403`.
- **Success:** `200 OK`:

```json
{
  "ok": true,
  "covered": ["enrollments", "submissions", "grading", "certificates", "discussions",
              "progress", "gamification", "billing", "calendar", "consent_ledger", "user_profile"],
  "uncovered": [],
  "exempt": [],
  "orphanExemptions": []
}
```

- **Errors:** `403 Forbidden` — not authorized.

## Internal (non-HTTP) contracts

### Registry contract extension (consumed by all eleven personal-data features)
`SubjectDataProvider` / `SubjectDataEraser` (009 `domain/ports.ts`) each gain:

```ts
storeKey(): StoreKey;   // maps a registration to a PERSONAL_DATA_STORES manifest entry (FR-001/002)
```

Each personal-data feature (enrollments, submissions, grading, certificates, discussions, progress,
gamification, billing, calendar) registers its provider+eraser against the existing
`SubjectDataRegistry` at module init.

### Completeness gate (pure domain function + invariant)
`checkCompleteness(manifest, registeredStoreKeys, exemptions) → CompletenessReport`. Wired into a startup
assertion and `erasure-completeness.invariant.test.ts` (`test:invariants:gate`). Fails closed on any
uncovered or orphan-exemption store (FR-002, FR-014).

### Worker subscribers / queues (003 `@repo/jobs`)
- Outbox single-owner subscribers for `data_rights.export_requested` → `ExportFulfiller.fulfill`, and
  `data_rights.erasure_requested` → `ErasureExecutor.execute`, registered on the worker `EventBusPort`.
  Optionally backed by BullMQ queues `data-rights.export` / `data-rights.erasure`
  (`removeOnFail:false` = DLQ). Retry/backoff + dead-letter via `OutboxRepository.markFailed`
  (`status='dead'`) / BullMQ failed retention. A request exhausting retries mirrors `dead` onto its
  request row (FR-005, FR-006, FR-007).
- Scheduled `HeldErasureEscalationJob` (worker, like 026's purge) sweeps `erasure_request` where
  `status='held' AND held_at < now() - HELD_ERASURE_SLA_DAYS` and escalates (FR-016).

### Erased-subject reference resolution (audit read path)
`AuditService.list` (025) resolves any `actorId` present in `erased_subject_reference` to its `pseudonym`
at projection time; the stored `audit_log` row and its hash are never modified (FR-008/009).

### Ports / events
- `LegalHoldPort` (place/lift/findActive/listActiveForSubject) implemented by a Prisma adapter.
- `ErasedSubjectReferencePort` (mint/resolve) implemented by a Prisma adapter.
- Events: `LegalHoldPlaced`, `LegalHoldLifted`, `ErasureHeld`, `ErasureHoldEscalated`,
  `DataRightsRequestDeadLettered`, `AuditReferencesResolved` (all redacted, FR-013).

### Config
- `HELD_ERASURE_SLA_DAYS` (default `30`) — suspension SLA before escalation (FR-016).
- `OUTBOX_RELAY_INTERVAL_MS` (existing, 003) — relay tick.

## Deferred (not in this release)
- Admin/compliance UI for the hold queue, DLQ review, and completeness dashboard (apps/admin) — backend
  routes ship here; UI lands with the admin compliance surface.
- A build-time codegen completeness check in addition to the runtime invariant (research D2 follow-up).
- Operator "replay from DLQ" endpoint — operators currently re-drive via the existing worker; an explicit
  replay route is a follow-up.
