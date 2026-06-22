# Implementation Plan: 020 — Subject-Data Erasure Engine

## Constitution check (Articles I–XX)
- **IV (compliance-first) / VIII (consent) / IX (retention & deletion path):** this feature *is* the
  deletion path for the data-principal erasure right — the core of the compliance posture. ✓
- **VII (multi-tenant isolation):** every eraser is scoped by `organizationId`; invariant `TENANT-ISOLATED`. ✓
- **XII (idempotency):** `@@unique([organizationId, requestId])` + P2002 = exactly-once execution. ✓
- **XIV (tamper-evident audit):** erasure emits hash-chained `data_rights.erasure_executed`; the ledger
  is DB-append-only; **audit & consent rows for the subject are never deleted** (erasure pseudonymizes
  the mutable PII, retains the append-only records as pseudonymous refs). ✓
- **XI/XIX (contract-first / frozen ports):** the `RetentionErasurePort` interface is unchanged — only its
  binding is repointed via `useExisting` (the FILE_LINK_PORT / consent-gate precedent). ✓
- **XV (tests):** unit + integration + ≥1 named safety invariant. ✓
- No exceptions required.

## Architecture (clean/hexagonal, mirrors existing modules)
```
apps/api/src/erasure/
  subject-erasure.registry.ts      # global singleton: register(eraser) / list(); domain modules fill it
  subject-eraser.ts                # the SubjectEraser interface + EraseResult value object
  erasure-orchestrator.service.ts  # runs registry erasers for a subject; writes ledger + audit; idempotent
  orchestrating-erasure.adapter.ts # implements RetentionErasurePort; delegates to the orchestrator
  erasure.module.ts                # imports ConsentModule+AuditModule; rebinds RETENTION_ERASURE_PORT (useExisting)
  erasers/
    account-eraser.ts              # registered by AccountsModule onModuleInit
    guest-eraser.ts                # registered by GuestsModule onModuleInit
    chat-eraser.ts                 # registered by ChatModule onModuleInit (reuses ChatModeration tombstone)
```
- **Registry placement:** `SubjectErasureRegistry` is provided by a tiny global module
  (`ErasureRegistryModule`) that PII modules import to register, and that `ErasureModule` reads. No PII
  module imports `ErasureModule` → acyclic (the Lumen `SubjectDataRegistry` shape).
- **Rebind:** `ErasureModule` imports `ConsentModule` and declares
  `{ provide: RETENTION_ERASURE_PORT, useExisting: OrchestratingErasureAdapter }`, so 012's
  `consent-admin.recordErasureRequest → routeErasure` now executes. `app.module` imports `ErasureModule`
  after `ConsentModule`.

## Shared-kernel additions (`packages/shared`)
- `DATA_RIGHTS_ACTIONS = ['data_rights.erasure_executed', 'data_rights.erasure_failed']` + typed event
  builders (`DataRightsEvents.erasureExecuted/erasureFailed`) — PII-free payloads (subjectKey + counts).
- Register `DATA_RIGHTS_ACTIONS` in `AuditRecorder`'s `KNOWN_ACTIONS` (else emission throws at runtime).

## Pseudonymization
- Deterministic, irreversible: `email → erased+<sha256(orgId:subjectKey)[:16]>@erased.invalid`,
  `displayName → 'Erased participant'`. No reverse map stored. `erasedAt = now()` (injected clock for
  deterministic tests). Re-erase is a no-op (already pseudonymous / ledgered).

## Schema (see data-model.md)
New append-only models `ErasureExecution`, `ErasureItem`; triggers added to `migrations-extra/append_only.sql`
and the test-harness TRUNCATE list. `Account.erasedAt` / `GuestIdentity.erasedAt` already exist — reused.

## Test strategy
- **unit:** pseudonymization fn (deterministic, irreversible, idempotent); orchestrator with fake erasers
  (idempotency via injected repo; PARTIAL on a throwing eraser).
- **integration (real DB):** seed an org+account+guest+chat; execute; assert PII pseudonymized, chat
  tombstoned, ledger + items + audit written; re-run → one execution.
- **invariants:** `ERASURE-COMPLETE` (no original PII recoverable), `APPEND-ONLY-SURVIVES`
  (consent_record + audit_event for subject still present and still UPDATE/DELETE-blocked),
  `TENANT-ISOLATED`, `IDEMPOTENT`.
