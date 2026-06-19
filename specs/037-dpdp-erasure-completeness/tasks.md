# Tasks: DPDP Erasure & Export Completeness

**Feature ID:** `037-dpdp-erasure-completeness` · plan: `specs/037-dpdp-erasure-completeness/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This slice **extends** 009
> (`SubjectDataRegistry`, `ExportFulfiller`, `ErasureExecutor`, `CryptoShredService`,
> `DataExportRepository.scrubForSubject`), 025 (`AuditService` / `PrismaAuditAdapter`), 026
> (`APPEND_ONLY_TABLES`), and 003 (`@repo/jobs` outbox relay + BullMQ + DLQ) — it does not rebuild them.
> No UI in this slice (backend `apps/api` + worker `apps/worker` only).

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/data-rights-completeness` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `data-rights-completeness.tokens.ts`
  (`ERASED_SUBJECT_REFERENCE_PORT`); create `apps/api/src/modules/legal-hold` with the same folders and
  `legal-hold.tokens.ts` (`LEGAL_HOLD_PORT`). [DSR-COMPLETE]
- [ ] T002 [setup] Add `HELD_ERASURE_SLA_DAYS` (default `30`) to the worker config schema/env loading in
  `apps/worker/src/config` (reuse existing `OUTBOX_RELAY_INTERVAL_MS`); no new queue infra beyond the 003
  relay + BullMQ `data-rights.export` / `data-rights.erasure` names. [DSR-COMPLETE]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `LegalHold` (id, tenantId, subjectId, reason, placedById, placedAt,
  liftedById?, liftedAt?, `@@index([tenantId, subjectId])`, `@@map("legal_hold")`) and
  `ErasedSubjectReference` (id, tenantId, subjectId, pseudonym, erasedAt,
  `@@unique([tenantId, subjectId])`, `@@map("erased_subject_reference")`) in
  `packages/database/prisma/schema.prisma`; extend `ErasureRequest.status` (string) with `held` | `dead`
  and add `heldAt DateTime? @map("held_at")`; extend `DataExportRequest.status` (string) with `cancelled`
  | `dead`. Generate the migration and add `legal_hold` + `erased_subject_reference` to the test-harness
  TRUNCATE list. [DSR-COMPLETE]
- [ ] T011 [schema] migrations-extra: add the partial-unique index
  `(tenant_id, subject_id) WHERE lifted_at IS NULL` on `legal_hold` (at-most-one active hold per subject);
  leave `audit_log` / `consent_record` append-only triggers untouched; do **not** add
  `erased_subject_reference` to `APPEND_ONLY_TABLES`. [DSR-COMPLETE]
- [ ] T012 [test] Schema invariant test: at most one active hold per subject (second active insert
  rejected by the partial unique), `erased_subject_reference` is unique per `(tenantId, subjectId)`, and
  cross-tenant reads of holds/references return 0 — `legal-hold.invariant.test.ts`. [DSR-COMPLETE]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `data-rights-completeness/domain/personal-data-stores.ts` — code constants
  `PERSONAL_DATA_STORES` (manifest: all eleven `{ key, owningModule, description }` for enrollments,
  submissions, grading, certificates, discussions, progress, gamification, billing, calendar,
  consent_ledger, user_profile) and `PERSONAL_DATA_EXEMPTIONS` (`{ key, reason }[]`); `StoreKey` type.
  [DSR-COMPLETE]
- [ ] T021 [domain] `data-rights-completeness/domain/check-completeness.ts` — pure
  `checkCompleteness(manifest, registeredStoreKeys, exemptions) → CompletenessReport`
  (`{ covered, uncovered, exempt, orphanExemptions, ok }`, `ok ⇔ uncovered.length===0 &&
  orphanExemptions.length===0`); `CompletenessReport` VO. [DSR-COMPLETE]
- [ ] T022 [test] Domain unit tests for `checkCompleteness`: full coverage → ok; a manifest store with no
  registered provider+eraser → uncovered + names it + not ok; a declared exemption removes a store from
  uncovered → exempt; an exemption with no manifest entry → orphanExemption + not ok —
  `check-completeness.spec.ts`. [DSR-COMPLETE]
- [ ] T023 [domain] `legal-hold/domain/legal-hold.ts` — `LegalHold` model + `HoldState` derivation
  (`active ⇔ liftedAt == null`, else `lifted`); typed errors `LegalHoldForbiddenError` (403),
  `LegalHoldAlreadyActiveError` (409), `LegalHoldNotActiveError` (409), `LegalHoldNotFoundError` (404);
  `LegalHoldPort` (place / lift / findActiveForSubject / listActiveForSubject / list) interface. [DSR-COMPLETE]
- [ ] T024 [test] Domain unit tests for `HoldState` derivation (active vs lifted) and the typed-error
  status mapping — `legal-hold.spec.ts`. [DSR-COMPLETE]
- [ ] T025 [domain] `data-rights-completeness/domain/erased-subject-reference.ts` —
  `SubjectPseudonym` VO (stable, opaque, non-reversible label e.g. `erased-subject-<short>` minted from
  the destroyed crypto-shred key context) + `ErasedSubjectReferencePort` (mint / resolve) interface;
  extend 009's `SubjectDataProvider` / `SubjectDataEraser` contracts in `consent/domain/ports.ts` with
  `storeKey(): StoreKey`. [DSR-COMPLETE]
- [ ] T026 [test] Domain unit tests: pseudonym is stable per subject and non-reversible; `storeKey()`
  values match `PERSONAL_DATA_STORES` keys — `erased-subject-reference.spec.ts`. [DSR-COMPLETE]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `data-rights-completeness/application/completeness.service.ts` — `CompletenessService.check()`
  reads `PERSONAL_DATA_STORES` + `PERSONAL_DATA_EXEMPTIONS` and the live `SubjectDataRegistry`
  registered `storeKey()`s (per-tenant where applicable), returns `CompletenessReport`; pure over
  injected manifest + registry. [DSR-COMPLETE]
- [ ] T031 [test] Use-case unit test: `CompletenessService.check` green with all eleven registered, fails
  and names the store when one registration is absent — `completeness.service.spec.ts`. [DSR-COMPLETE]
- [ ] T032 [app] `legal-hold/application/legal-hold.service.ts` — `place` / `lift` / `list` with
  org-scoped compliance authority via `PolicyService` (008; `org_admin`+ in org or `super_admin`, else
  `LegalHoldForbiddenError`); `place` rejects a second active hold (`LegalHoldAlreadyActiveError`);
  `lift` rejects an already-lifted hold (`LegalHoldNotActiveError`) / missing (`LegalHoldNotFoundError`)
  and resumes any `held` `ErasureRequest` for the subject (re-emit `data_rights.erasure_requested`,
  returns `resumedErasureId`); Clock + IdGenerator injected; emits `LegalHoldPlaced` / `LegalHoldLifted`
  + redacted audit. [DSR-COMPLETE]
- [ ] T033 [test] Use-case unit tests (clock injected, deterministic): authority enforced (403),
  second active hold → 409, lift already-lifted → 409, lift missing → 404, lift resumes a held erasure —
  `legal-hold.service.spec.ts`. [DSR-COMPLETE]
- [ ] T034 [app] Extend 009 `DataRightsService.requestExport` / `requestErasure` to **accept off the
  request path**: persist `pending` + `appendToOutbox` (`data_rights.export_requested` /
  `data_rights.erasure_requested`) instead of inline fulfilment; `requestErasure` records `held` +
  `heldAt` (not enqueued) when an active `LegalHold` exists (via `LegalHoldPort.findActiveForSubject`),
  emitting `ErasureHeld` + redacted audit. [DSR-COMPLETE]
- [ ] T035 [test] Use-case unit tests: accept returns `pending` + outbox event, no inline fulfilment;
  erasure under an active hold returns `held` + sets `heldAt` + emits `ErasureHeld`, never enqueued —
  `data-rights.service.spec.ts`. [DSR-COMPLETE]
- [ ] T036 [app] Extend 009 `ErasureExecutor.execute`: short-circuit on `status==='completed'`
  (idempotent); refuse/suspend under an active hold (set `held`, not `completed`); **before** completion,
  cancel any in-flight (`pending`/`processing`) `DataExportRequest` for the subject (set `cancelled`) and
  call `DataExportRepository.scrubForSubject`; fan out over every registered eraser (crypto-shred reused);
  mint `ErasedSubjectReference` pseudonym (`AuditReferencesResolved` + redacted audit) before marking
  `completed`. [DSR-COMPLETE]
- [ ] T037 [test] Use-case unit tests: completed short-circuit (no second export copy, no partial
  re-erase); held when an active hold exists; in-flight export cancelled + scrubbed before `completed`;
  pseudonym minted once — `erasure-executor.spec.ts`. [DSR-COMPLETE]
- [ ] T038 [app] `data-rights-completeness/application/held-erasure-escalation.service.ts` —
  `HeldErasureEscalationService.sweep()` finds `ErasureRequest` `status==='held' AND heldAt < now() -
  HELD_ERASURE_SLA_DAYS` and emits `ErasureHoldEscalated` + redacted audit + operator notification (via
  outbox); never auto-lifts the hold; Clock injected. [DSR-COMPLETE]
- [ ] T039 [test] Use-case unit test (clock injected): a held erasure past the SLA escalates exactly once
  per sweep and the hold remains in place; under the SLA → no escalation —
  `held-erasure-escalation.service.spec.ts`. [DSR-COMPLETE]
- [ ] T040 [app] `data-rights-completeness/application/audit-reference-resolution.ts` — extend 025
  `AuditService.list` projection to resolve any `actorId` present in `erased_subject_reference` to its
  `pseudonym` at read time (`ErasedSubjectReferencePort.resolve`); never mutates the stored `audit_log`
  row or its hash. [DSR-COMPLETE]
- [ ] T041 [test] Use-case unit test: a listed audit entry for an erased subject shows the pseudonym, an
  entry for a non-erased subject is unchanged, and the stored row/hash is untouched —
  `audit-reference-resolution.spec.ts`. [DSR-COMPLETE]

## Phase 5 — Infrastructure (adapters)
- [ ] T050 [infra] `legal-hold/infrastructure/prisma-legal-hold.repository.ts` —
  `PrismaLegalHoldRepository` implementing `LegalHoldPort` (place in a tx + `appendToOutbox`
  `LegalHoldPlaced`; lift + `LegalHoldLifted`; `findActiveForSubject` / `listActiveForSubject` filtered
  by `tenantId` + `liftedAt IS NULL`; paginated `list`); swallow the partial-unique violation →
  `LegalHoldAlreadyActiveError`. [DSR-COMPLETE]
- [ ] T051 [test] Integration against local Postgres: place persists + emits `LegalHoldPlaced`, second
  active place → conflict, lift emits `LegalHoldLifted`, queries are tenant-scoped —
  `legal-hold.integration.test.ts`. [DSR-COMPLETE]
- [ ] T052 [infra] `data-rights-completeness/infrastructure/prisma-erased-subject-reference.repository.ts`
  — `PrismaErasedSubjectReferenceRepository` implementing `ErasedSubjectReferencePort` (`mint` upserts
  once per `(tenantId, subjectId)`; `resolve` maps subjectIds → pseudonyms; tenant-scoped). [DSR-COMPLETE]
- [ ] T053 [test] Integration: mint is idempotent (one row per subject), resolve returns the pseudonym,
  cross-tenant resolve returns nothing — `erased-subject-reference.integration.test.ts`. [DSR-COMPLETE]
- [ ] T054 [infra] Add a `SubjectDataProvider` + `SubjectDataEraser` adapter (each with `storeKey()`) for
  the nine net-new personal-data features, registered against 009's `SubjectDataRegistry` at module init:
  `enrollments`, `submissions`, `grading`, `certificates`, `discussions`, `progress`, `gamification`,
  `billing`, `calendar` — under each feature's `apps/api/src/modules/<module>/infrastructure/
  <module>-subject-data.adapter.ts`. [DSR-COMPLETE]
- [ ] T055 [test] Integration: each adapter contributes the subject's data on export (attributed by
  `storeKey`) and renders it unrecoverable on erasure; the registry exposes all eleven `storeKey()`s —
  `subject-data-adapters.integration.test.ts`. [DSR-COMPLETE]
- [ ] T056 [infra] Worker single-owner outbox subscribers in `apps/worker`: `data_rights.export_requested`
  → `ExportFulfiller.fulfill`, `data_rights.erasure_requested` → `ErasureExecutor.execute` (optionally
  on BullMQ `data-rights.export` / `data-rights.erasure`, `removeOnFail:false`); retry/backoff +
  dead-letter via `OutboxRepository.markFailed` (`status='dead'`) mirrored onto the request row
  (`DataExportRequest` / `ErasureRequest` → `dead`) with a `DataRightsRequestDeadLettered` redacted audit.
  [DSR-COMPLETE]
- [ ] T057 [test] Integration: export fan-out assembles every source attributed by `storeKey`; a
  repeatedly-failing job routes to `dead` and mirrors `dead` onto the request row + emits
  `DataRightsRequestDeadLettered`; re-run of a completed request is exactly-once —
  `data-rights-worker.integration.test.ts`. [DSR-COMPLETE]
- [ ] T058 [infra] Scheduled `HeldErasureEscalationJob` in `apps/worker` (like 026's purge sweep)
  invoking `HeldErasureEscalationService.sweep()` on a timer with `HELD_ERASURE_SLA_DAYS`. [DSR-COMPLETE]
- [ ] T059 [test] Integration: with `HELD_ERASURE_SLA_DAYS=0` a held erasure escalates (writes
  `data_rights.erasure_hold_escalated` + notifies the operator) without lifting the hold —
  `held-erasure-escalation.integration.test.ts`. [DSR-COMPLETE]

## Phase 6 — Presentation
- [ ] T060 [api] `legal-hold/presentation/legal-hold.controller.ts` under `JwtAuthGuard` +
  org-scoped compliance policy guard: `POST /v1/legal-holds` (201, `Idempotency-Key` required, validated
  DTO `{ subjectId, reason }`, repeat key → existing hold), `POST /v1/legal-holds/{id}/lift` (200,
  `Idempotency-Key` required, returns `resumedErasureId?`), `GET /v1/legal-holds?subjectId=&active=&page=
  &pageSize=` (200, paginated); typed errors 403/409/404/422; OpenAPI tag `legal-holds`; per-route rate
  limits. [DSR-COMPLETE]
- [ ] T061 [test] Contract/e2e test: place → 201, missing authority → 403, second active → 409, lift
  already-lifted → 409, lift missing → 404, blank `subjectId`/`reason` → 422, list paginates +
  tenant-scoped — `legal-hold.e2e.test.ts`. [DSR-COMPLETE]
- [ ] T062 [api] `data-rights-completeness/presentation/completeness.controller.ts` under `JwtAuthGuard`
  + org-scoped compliance policy guard: `GET /v1/data-rights/completeness` (200, live `CompletenessReport`;
  403 if not authorized); OpenAPI tag `data-rights`. [DSR-COMPLETE]
- [ ] T063 [test] Contract/e2e test: completeness report returns covered/uncovered/exempt/orphan and
  `ok`; non-compliance actor → 403 — `completeness.e2e.test.ts`. [DSR-COMPLETE]
- [ ] T064 [api] Surface the new observable states on 009's existing `DataRightsController` responses
  (unchanged signature): `GET …/exports/{id}` includes `cancelled` | `dead`; `GET …/erasures/{id}`
  includes `held` | `dead`; `POST …/erasures` returns `202 { status: "held" }` under an active hold;
  regenerate the OpenAPI doc + `@repo/api-client`. [DSR-COMPLETE]
- [ ] T065 [test] Contract test: export/erasure status responses expose the new states; OpenAPI emit +
  `@repo/api-client` regen verified — `data-rights-states.e2e.test.ts`. [DSR-COMPLETE]

## Phase 7 — Wire & cross-module
- [ ] T070 [wire] `LegalHoldModule` imports `AuthModule` (PolicyService) + 009's consent/data-rights
  module + `@repo/jobs`; provides `LegalHoldService`, binds `LEGAL_HOLD_PORT` → `PrismaLegalHoldRepository`;
  exports `LegalHoldService` + `LegalHoldPort` (consumed by `DataRightsService` / `ErasureExecutor` for
  the active-hold check). [DSR-COMPLETE]
- [ ] T071 [wire] `DataRightsCompletenessModule` imports the consent module (`SubjectDataRegistry`),
  `AuthModule`, audit (025) + `@repo/jobs`; provides `CompletenessService`,
  `HeldErasureEscalationService`, binds `ERASED_SUBJECT_REFERENCE_PORT` →
  `PrismaErasedSubjectReferenceRepository`; rebinds 025's `AuditService.list` projection to use the
  resolution; runs `checkCompleteness` as a startup assertion (fail-closed). [DSR-COMPLETE]
- [ ] T072 [wire] Register the nine `SubjectDataProvider` + `SubjectDataEraser` adapters against 009's
  `SubjectDataRegistry` in each feature module's init; register the worker outbox subscribers
  (single-owner) + the scheduled escalation job in `apps/worker`'s bootstrap. [DSR-COMPLETE]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
> File: `apps/api/src/modules/data-rights-completeness/erasure-completeness.invariant.test.ts`
- [ ] INV-1 COVERAGE-FAIL-CLOSED: every `PERSONAL_DATA_STORES` entry has a registered provider **and**
  eraser (matched by `storeKey()`) or a declared exemption with a reason; any uncovered or
  orphan-exemption store makes `checkCompleteness.ok === false` and names the store. (FR-002, FR-014, SC-003)
- [ ] INV-2 AUDIT-NEVER-REWRITTEN: erasure destroys the crypto-shred key + pseudonymizes/scrubs cleartext
  but writes nothing destructive to `audit_log` / `consent_record`; the hash chain still verifies
  (`verifyAuditChain`) and references resolve to the pseudonym at read time. (FR-008, FR-009, SC-005)
- [ ] INV-3 ERASURE-ONCE-PER-SUBJECT: `ErasureRequest @@unique(tenant_id, subject_id)` +
  `status==='completed'` short-circuit + convergent erasers ⇒ a re-run completes exactly once — no second
  export copy, no partial re-erase. (FR-006, SC-004)
- [ ] INV-4 NO-CLEARTEXT-AFTER-ERASURE: an in-flight export is `cancelled` and every export `result` for
  the subject scrubbed before the erasure is marked `completed`. (FR-015, SC-002)
- [ ] INV-5 ERASURE-BLOCKED-UNDER-HOLD: a subject with an active `LegalHold` is recorded `held`, never
  `completed`/`failed`; lifting the last active hold resumes it. (FR-010, FR-011, SC-006)
- [ ] INV-6 HOLD-AUTHORITY-ORG-SCOPED: only an actor passing the org-scoped compliance authority check may
  place/lift a hold; holds never auto-expire. (FR-016)
- [ ] INV-7 NO-SILENT-STALL: a `held` erasure older than `HELD_ERASURE_SLA_DAYS` is escalated (audit +
  operator notification) without auto-lifting the hold. (FR-016)
- [ ] INV-8 TENANT-ISOLATION: every manifest cross-check, hold, reference, export, and erasure query
  filters by `tenantId`; no cross-org path reaches, exports, or erases another org's data. (FR-012, Art. IV)
