# Tasks: 020 — Subject-Data Erasure Engine

Layer order: schema → shared → domain → application → infrastructure (erasers) → presentation(n/a) → wire.

## Schema
- [ ] T001 Add `ErasureExecution` + `ErasureItem` models + enums (`ErasureStatus`, `ErasureDomain`,
  `ErasureItemAction`) to `schema.prisma` with `@@map` snake_case, unique + indexes (data-model.md).
- [ ] T002 Add `erasure_execution` / `erasure_item` to the test-harness TRUNCATE list (leaf→root).
- [ ] T003 `prisma migrate dev --name 020_subject_data_erasure`; add append-only triggers for both tables
  to `migrations-extra/append_only.sql` and apply to the test DB; `@repo/database build`.

## Shared kernel (`packages/shared`)
- [ ] T004 Add `DATA_RIGHTS_ACTIONS` + `DataRightsEvents.erasureExecuted/erasureFailed` (PII-free) and
  export them; mirror an existing `*Events` builder file.
- [ ] T005 Register `DATA_RIGHTS_ACTIONS` in `AuditRecorder` `KNOWN_ACTIONS`.

## Domain / application (`apps/api/src/erasure`)
- [ ] T006 `subject-eraser.ts` — `SubjectEraser` interface (`domain`, `erase(subject, ctx): Promise<EraseResult>`)
  + `EraseResult` ({ action, affectedCount, detail? }) + `ErasureSubject` value object.
- [ ] T007 `subject-erasure.registry.ts` — injectable singleton: `register(e)`, `list()`.
- [ ] T008 `pseudonymize.ts` — deterministic irreversible helpers (email/displayName), unit-tested.
- [ ] T009 `erasure-orchestrator.service.ts` — `execute(input)`: idempotency check on `(orgId, requestId)`,
  run each registered eraser fail-isolated, persist `ErasureExecution` + `ErasureItem`s, emit audit; clock injected.
- [ ] T010 `orchestrating-erasure.adapter.ts` — implements `RetentionErasurePort.routeErasure` → orchestrator.

## Erasers (registered by their owning modules — no new edges)
- [x] T011 `account-eraser.ts` in AccountsModule — reuses `AccountsService.anonymizeAccount`
  (extracted so self-service `/me/erase` + the orchestrator share ONE path); tenant-guarded by membership; self-registers.
- [x] T012 `guest-eraser.ts` in GuestsModule — raw @Global PRISMA (GuestsService is request-scoped); self-registers.
- [~] T013 `chat-eraser.ts` — **moved to follow-up F-A** (the registry is open; account+guest ship now). Honestly flagged, not silently dropped.

## Wire
- [ ] T014 `erasure.module.ts` — imports `ErasureRegistryModule`, `ConsentModule`, `AuditModule`;
  provides orchestrator + adapter; `{ provide: RETENTION_ERASURE_PORT, useExisting: OrchestratingErasureAdapter }`.
- [ ] T015 `ErasureRegistryModule` (global) exporting the registry; imported by Accounts/Guests/Chat modules.
- [ ] T016 Register `ErasureModule` in `app.module` after `ConsentModule`.

## Tests
- [ ] T017 unit — pseudonymize (deterministic/irreversible/idempotent); orchestrator idempotency + PARTIAL.
- [ ] T018 integration — execute against real DB: PII pseudonymized, chat tombstoned, ledger+items+audit written; re-run = 1 execution.
- [ ] T019 invariants — `ERASURE-COMPLETE`, `APPEND-ONLY-SURVIVES` (consent+audit rows persist & stay UPDATE/DELETE-blocked), `TENANT-ISOLATED`, `IDEMPOTENT`.
- [ ] T020 regression — the existing 012 `recordErasureRequest` test stays green; add one asserting it now erases.

## Shipped scope (this branch)
Engine + ledger + idempotency + append-only triggers + port rebind + **ACCOUNT & GUEST** erasers,
with ERASURE-COMPLETE / APPEND-ONLY-SURVIVES / TENANT-ISOLATED / IDEMPOTENT / PARTIAL invariants green.

## Follow-up (registry is open; tracked, not silently skipped)
- [ ] F-A CHAT eraser (tombstone the subject's messages via `ChatModerationService`).
- [ ] F-B recording/files blob erasers (object-store delete for subject-owned artifacts).
- [ ] F-C attendance eraser (pseudonymize subject presence/segments).
- [ ] F-D surface partial-failure retry to feature 021 rights portal.
