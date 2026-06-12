# Quickstart: Audit Logs & Compliance Evidence (feature 009)

How to exercise the tamper-evident audit backbone and the evidence surfaces locally.
This is a **validation/run guide** — implementation lives in `tasks.md` + the
implementation phase. References: [data-model.md](./data-model.md),
[contracts/](./contracts/), [plan.md](./plan.md).

## Prerequisites

- Dev Postgres up (Docker container `videomeet-pg` on `localhost:5434`):
  ```powershell
  docker start videomeet-pg
  Test-NetConnection localhost -Port 5434   # expect TcpTestSucceeded : True
  $env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
  ```
- Dependencies installed at the repo root: `pnpm install`.

## 1. Apply the migration (chain columns + append-only triggers)

```powershell
# After schema.prisma adds AuditEvent.sequence/prevHash/hash + AuditChainHead,
# and the migration's migration.sql tail includes the append_only.sql trigger block:
pnpm --filter @repo/database migrate:dev -- --name audit_hash_chain
```

Confirm the triggers exist (append-only is now DB-enforced):

```powershell
# psql into the dev DB and list triggers on the audit table
docker exec -it videomeet-pg psql -U videomeet -d videomeet -c "\d+ \"AuditEvent\""
# expect: audit_event_no_update (BEFORE UPDATE), audit_event_no_delete (BEFORE DELETE)
```

The `consent_record` template block is a no-op until feature 012 creates that table
(guarded by `to_regclass('public.consent_record')`); 008's recording-table triggers
are created by this same block.

## 2. Regenerate the API contract + client (after the read/evidence endpoints land)

```powershell
pnpm --filter @repo/api-client generate   # runs openapi:emit first; commits src/schema.ts
```

## 3. Run the integrity + evidence test suites

```powershell
# API suite (DB-hitting) — sequentially per the gate rule
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm --filter @repo/api test

# Admin UI suite (run in isolation if the machine is loaded — load flakiness, not a defect)
pnpm --filter @repo/admin test
```

### What the API tests prove (maps to Success Criteria)

- **Hash chain + verify-intact** (SC-001): append a sequence of events for an org;
  each carries `sequence` + `prevHash` + `hash`; `GET …/audit/verify` → `intact: true`.
- **Tamper detection** (SC-001): in a **test-only** txn,
  `SET LOCAL session_replication_role = 'replica'` (bypasses the trigger), then alter
  one event's content / delete a row / swap two sequences; `verify` →
  `intact: false` with `brokenAtSequence: N` and the right `reason`; an **independent
  second org** still verifies `intact`.
- **DB append-only refusal** (SC-002): a normal `UPDATE`/`DELETE` of an `AuditEvent`
  row (via Prisma or raw, **without** the replica escape) is **refused** — the trigger
  raises; the row is unchanged and present.
- **Concurrency — no fork/gap** (SC-004): fire N parallel `record()` calls in one org;
  the resulting chain has unique strictly-monotonic sequences and a correct `prevHash`
  linkage (exactly one well-ordered chain).
- **Transactional atomicity** (SC-006): a rolled-back caller txn leaves **no** event,
  no sequence, no head advance, no gap; a committed one always has its event.
- **Emit-through-hardened-store** (SC-005): drive a 001 identity event, a 003 admission
  decision, and an 008 recording event **through the unchanged `AuditRecorder`**; each
  lands with `sequence` + `prevHash` + `hash` and the org chain verifies — proving the
  earlier features now flow through the hardened store and there is **one** store.
- **Payload scrub** (SC-010): an event whose payload carries a forbidden key
  (`password`/`token`/…) is stored with that key stripped.
- **Redaction by role** (SC-009): the same events read as **support** show metadata but
  no message bodies/file contents/recording media; a **crafted request** for a redacted
  field still omits it; an **auditor** can read every surface but no write route exists;
  ambiguous fields default to hidden.
- **Filter / export + tenant isolation** (SC-007): filtering by actor / session / type /
  time returns exactly the matching events with stable pagination; export is faithful;
  a viewer of another org sees none.
- **Timeline** (SC-008): a session driven through its lifecycle yields a chronological,
  single-narrative timeline (only that session's events), deterministic on equal
  timestamps (the `sequence` tiebreak).
- **Evidence pack** (SC-011): one `GET …/evidence-pack` returns timeline + recording
  metadata/`contentHash`/access trail + empty `fileAccess`/`consent` seams + the
  verification result; auditor-exportable read-only; another org → 404.
- **Tamper surfacing** (SC-012): a broken chain is reflected in `verify` and in any
  pack covering the broken segment.
- **Attribution survives erasure** (SC-016): an erased actor's events stay attributable
  (pseudonymous ref / "Erased user") and the chain still verifies.

## 4. Exercise the surfaces by hand (optional)

With the API running (`pnpm --filter @repo/api dev`) and an Owner/Admin/Auditor
session for an org (see `apps/api/test/helpers.ts` for token minting):

```powershell
$h = @{ Authorization = "Bearer $token" }

# Filterable explorer
Invoke-RestMethod -Headers $h "http://localhost:3000/orgs/$orgId/audit/events?action=recording.viewed"

# Session timeline
Invoke-RestMethod -Headers $h "http://localhost:3000/orgs/$orgId/audit/sessions/$sessionRef/timeline"

# Chain verification (intact / broken-at-N)
Invoke-RestMethod -Headers $h "http://localhost:3000/orgs/$orgId/audit/verify"

# One-click evidence pack
Invoke-RestMethod -Headers $h "http://localhost:3000/orgs/$orgId/audit/sessions/$sessionRef/evidence-pack"
```

Try an **in-band edit** and watch the database refuse it:

```powershell
docker exec -it videomeet-pg psql -U videomeet -d videomeet -c \
  "UPDATE \"AuditEvent\" SET action='tampered' WHERE id='<some-id>';"
# expect: ERROR:  AuditEvent is append-only (feature 009): UPDATE refused
```

## 5. Admin UI

```powershell
pnpm --filter @repo/admin dev
```

- **Audit explorer** (`/audit`) — filter by user / session / type / date; export.
- **Session timeline** — open a session's chronological narrative (keyboard-navigable;
  status not conveyed by color alone — WCAG 2.2 AA).
- **Redacted support view** — a support-profile viewer sees the timeline without
  message bodies/file contents/recording media.
- **Evidence pack** — one-click export; a tamper banner (non-color-only) appears if
  `verification.intact === false`.

All strings are i18n keys (en + hi in `apps/admin/src/locales/`); HTTP is MSW-mocked
from the OpenAPI contract in tests.

## Gates (must be green before merge)

```powershell
pnpm -r typecheck
pnpm -r lint
pnpm -r build
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r --workspace-concurrency=1 test     # SEQUENTIAL — avoids jsdom/DB thrash
pnpm --filter @repo/api-client generate     # contract in sync
```
