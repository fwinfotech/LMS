# Quickstart — Attendance & Participation Tracking (013)

**Branch**: `013-attendance` | **Date**: 2026-06-13 · [spec.md](./spec.md) ·
[plan.md](./plan.md) · [data-model.md](./data-model.md) ·
[contracts/](./contracts/README.md)

How to exercise feature 013 locally: drive a participant through a realistic presence
pattern (join → drop → reconnect → breakout → leave), **finalize** the session and confirm
the attendance record's credited duration is the **SUM of present segments** (not wall-clock),
mark **present** by a server-side completion rule, apply a **host override**, **issue +
verify + revoke** an idempotent certificate, **export** the report as CSV/PDF, and confirm
every event lands on the **009 hash-chained timeline** — and that feature **011's
`ATTENDANCE`/`CERTIFICATE` required step now flows through this feature's real engine**
(replacing the safe-default stub).

> All external services are behind ports/adapters and mocked in tests (LiveKit, Razorpay,
> SMTP, S3 — standing decisions). No live SFU/payment/email/storage calls run here. The
> server-rendered **PDF** and the verify-link **QR** are produced by dependency-free
> in-module writers (no headless browser, no new runtime dependency — research R6).

---

## 0. Prerequisites

```powershell
# Postgres 17 dev DB (Docker container videomeet-pg on localhost:5434)
docker start videomeet-pg          # if not already running
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"

# Install + generate the Prisma client + the API client (from repo root)
pnpm install
pnpm --filter @repo/database generate
```

## 1. Apply the schema (4 additive models + 2 enums + append-only guards)

New models: append-only `AttendanceSegment`, `AttendanceRecord`, `Certificate`,
`AttendanceExport`; new enums `AttendanceVerdict`, `CertificateStatus`. The append-only
BEFORE-UPDATE/DELETE guards for `AttendanceSegment` (closed rows immutable) and `Certificate`
(issuance facts immutable; only the revocation transition allowed) are added to
`packages/database/prisma/migrations-extra/append_only.sql` (the `to_regclass`-guarded
template feature 009 established — it binds when the tables exist).

```powershell
pnpm --filter @repo/database migrate:dev -- --name 013_attendance
# then apply the migrations-extra (the repo's documented apply step for non-declarative SQL)
```

## 2. Build the API contract + client

```powershell
pnpm --filter @repo/api openapi:emit          # emits apps/api/openapi.json (attendance.* paths)
pnpm --filter @repo/api-client generate       # regenerates + commits packages/api-client/src/schema.ts
```

## 3. Seed an org, a meeting (optionally template-driven), and a live session

Use the existing 001/002 flows (see their quickstarts) to create an org, an EDUCATION/FITNESS
**meeting**, and (optionally) select an **011 template** that declares `ATTENDANCE` and
`CERTIFICATE` required steps and a completion rule
(`config.requiredSteps`, `config.completionRule = { minMinutes: 30, minPercent: 50 }`). Start
the meeting and open the **004 media session** (`MediaSession`). Note the `mediaSessionId`.

## 4. Drive a presence pattern and watch the segment ledger fill

With a participant (member or guest) session token, exercise the **004** media flow so the
**`PRESENCE_SEGMENT_PORT`** captures each interval into `AttendanceSegment`:

1. Mint a media token + `confirmConnected` (`CONNECTING→CONNECTED`) → **segment 1 opens**.
2. Simulate a drop (let the reconcile sweeper run, or `confirmConnected` to `RECONNECTING`
   then drop) → **segment 1 closes** (`closeReason: 'DROPPED'`).
3. Reconnect (mint + `confirmConnected`) → **segment 2 opens**.
4. Get placed into a **007 breakout room** and back (a `BreakoutEvent` MOVED pair) — breakout
   time is derived, not a separate segment row.
5. Clean `leave` → **the open segment closes** (`closeReason: 'LEAVE'`).

> In tests, the sweepers are disabled (`NODE_ENV=test`); call the segment recorder / sweeper
> directly, exactly as 004's specs do (Article X — server-authoritative, not timing-dependent).

## 5. Finalize and confirm the segment-sum (the headline invariant)

```
POST /orgs/:orgId/sessions/:mediaSessionId/attendance:finalize
     { "issueCertificates": true }
```

Then read the report:

```
GET /orgs/:orgId/attendance?mediaSessionId=:mediaSessionId
```

Confirm for the reconnect+breakout participant:
- **one** record (`recordId`), `creditedMinutes` = **segment 1 + segment 2 + breakout**
  (the offline gap **excluded**) — **not** `firstJoinAt→lastLeaveAt` wall-clock (SC-002).
- a participant admitted-but-never-connected (a `LobbyArrival` with no segment) → an **ABSENT**
  no-show record (SC-005).
- re-running `:finalize` yields the **identical** record set (reconciles / idempotent — SC-001).

## 6. Server-side "present" + a host override

- With `minMinutes: 30`, a participant whose segment-sum is **≥ 30 min** → `derivedVerdict:
  PRESENT`; **< 30 min** with some presence → `PARTIAL`; the boundary is **inclusive** (exactly
  30:00 → PRESENT) (SC-004).
- Override a borderline participant:
  ```
  POST /orgs/:orgId/attendance/:recordId/override   { "verdict": "PRESENT", "reason": "phone audio" }
  ```
  Confirm `effectiveVerdict: PRESENT`, the derived segments unchanged, `priorDerivedVerdict`
  recorded, and that a **non-host / auditor / cross-tenant** override attempt → **403** (SC-006).
  Re-run `:finalize` and confirm the override **survives** (R4).

## 7. Certificates — issue (idempotent), verify (public), revoke

```
POST /orgs/:orgId/sessions/:mediaSessionId/certificates:issue
```
- A certificate is created for **every effective-PRESENT** subject (incl. the override-present
  one) and **no** non-present subject; re-running creates **zero** duplicates (`created: 0`) —
  one identity per subject+session (SC-008). Capture a `verifyUrl` (the raw token is returned
  **once**).
- **Public verify** (no auth):
  ```
  GET /verify/certificates/:token   → { "valid": true, "status": "VALID", "subjectDisplayName": …, "criteriaMet": …, "issuedAt": … }
  ```
  A made-up token → `{ "valid": false, "status": "NOT_VALID_UNKNOWN" }` (always 200; SC-009).
- **Revoke**:
  ```
  POST /orgs/:orgId/certificates/:certificateId/revoke   { "reason": "issued in error" }
  ```
  Verify again → `NOT_VALID_REVOKED`; the issuance record persists (SC-010).

## 8. Export the report as audited CSV/PDF artifacts

```
GET /orgs/:orgId/attendance/export?format=csv&mediaSessionId=:mediaSessionId
GET /orgs/:orgId/attendance/export?format=pdf&from=2026-06-01T00:00:00Z&to=2026-06-30T23:59:59Z
```
- CSV is a faithful machine-readable artifact (header + one row per attendance line); PDF is a
  self-describing `application/pdf` (org + scope/range + table). An **empty range** → a **valid
  empty** artifact, HTTP 200 (SC-007).
- Confirm an `AttendanceExport` row + an `attendance.exported` audit event (actor / scope /
  format / row count). An **Auditor** may export (a read); a **cross-org** viewer sees **none**
  of the data (SC-014).

## 9. Confirm the 009 timeline + the 011 seam fill

- Reconstruct the session timeline (009) for `:mediaSessionId` and confirm the ordered events:
  `… recording stop → attendance.finalized → attendance.certificate_issued → end`, each
  hash-chained, attributed, correlated, with **no** sensitive content (SC-012).
- For the template-driven meeting, confirm `GET …/required-steps` shows the `ATTENDANCE` (and
  `CERTIFICATE`) step **SATISFIED** after finalize/issue, with `satisfactionSource:
  'ATTENDANCE_FINALIZED'` / `'CERTIFICATES_ISSUED'` (the real engine — replacing the
  safe-default `'RECORDED'`), that 011's gate still **blocks** an unsatisfied step, and that
  011's declaration/gating/record are otherwise **unchanged** (SC-011).

## 10. Gates (must be green before done)

```powershell
pnpm -r typecheck
pnpm -r lint
pnpm -r build
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r --workspace-concurrency=1 test     # run package suites SEQUENTIALLY (avoids jsdom/DB thrash)
```

> The `apps/api` DB-integration suite runs in one fork; a Windows "Worker exited unexpectedly"
> with **no** `× test name` failure is an infra crash — re-run `pnpm --filter @repo/api test`
> (accept the first clean pass). An isolated admin/web re-run clears load-induced UI-timeout
> flakiness.
