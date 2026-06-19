# Implementation Plan: DPDP Erasure & Export Completeness

**Feature ID:** `037-dpdp-erasure-completeness`
**Inputs:** `speckit-prompts/037-dpdp-erasure-completeness/plan.md` · spec: `specs/037-dpdp-erasure-completeness/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

This feature closes three gaps left by built modules: (1) it makes DSR coverage a **registered,
auto-verified property** via a central manifest + completeness gate; (2) it moves 009's **inline**
export/erasure fulfilment to **idempotent worker jobs with a DLQ** (003); and (3) it reconciles erasure
with the **append-only audit trail** (025) by resolving erased-subject references to a stable pseudonym,
and adds an **org-scoped legal hold** (the concept 026 noted as absent) with a 30-day escalation SLA. It
extends 009's `SubjectDataRegistry` / `ExportFulfiller` / `ErasureExecutor` / `CryptoShredService` rather
than rebuilding them.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). The compliance/hold/DLQ admin UI lands on
  React 19 with the admin compliance surface; **no UI is built in this slice** (backend + worker only).
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `@repo/shared-kernel` (`Clock`, `IdGenerator`, `AuditRecordPort`, `ForbiddenError`/`NotFoundError`),
  `@repo/jobs` (outbox `appendToOutbox` + `OutboxRepository`/`OutboxDispatcher` with FOR UPDATE SKIP
  LOCKED + retry/DLQ; `BullJobQueue`/`createWorker`). Consumes 009's `SubjectDataRegistry`,
  `ExportFulfiller`, `ErasureExecutor`, `CryptoShredService`, `DataExportRepository.scrubForSubject`;
  025's `PrismaAuditAdapter` + `AuditService`; 026's `APPEND_ONLY_TABLES`; 008's `PolicyService`.
- **Storage:** PostgreSQL — new models `legal_hold`, `erased_subject_reference`; extended
  `erasure_request` (`held` / `dead` status + `held_at`) and `data_export_request` (`cancelled` / `dead`
  status). Manifest (`PERSONAL_DATA_STORES`) + exemptions are **code constants**, not tables (mirrors
  026's `PURGEABLE_TABLES`). Raw SQL only for the partial-unique active-hold index (migrations-extra) and
  the held-escalation sweep. Reuses the 003 `outbox_event` relay; never writes to `audit_log` /
  `consent_record` destructively.
- **Testing:** Vitest — unit (`checkCompleteness` coverage/exemption/orphan cases; pseudonym stability;
  hold-state derivation), integration (worker fan-out export assembly + erasure executor incl.
  cancel-and-scrub of in-flight export, hold place/lift→resume, DLQ routing, audit-reference resolution
  leaving the hash chain intact via `verifyAuditChain`), invariant (`erasure-completeness.invariant.test.ts`
  — manifest vs. registry fail-closed; erasure-preserves-audit; cross-tenant isolation — in
  `test:invariants:gate`). Contract via the shared OpenAPI emit + `@repo/api-client` regen.
- **Target Platform:** api (NestJS `modules/data-rights-completeness` + `modules/legal-hold`; extends
  `modules/consent`) **and** worker (outbox subscribers + scheduled held-escalation sweep, `apps/worker`).
- **Project Type:** SpecKit "Web application" structure; this slice touches `apps/api`, `apps/worker`, and
  `packages/database` (schema + migration). The admin UI is built later.
- **Performance Goals:** request acceptance (persist `pending` + emit) p95 < 200 ms (off the fulfilment
  path, FR-005/SC-007); export assembly fan-out completes < 24 h; erasure completes < 7 days; hold
  place/lift p95 < 200 ms; completeness check < 50 ms (in-memory over the manifest).
- **Constraints:** tenant isolation (IV) on every hold/reference/export/erasure query and the per-tenant
  completeness check (FR-012); org-scoped compliance authorization in the application layer via
  `PolicyService` (V, FR-016); append-only audit/consent never deleted or rewritten (II/IX, FR-008/009);
  jobs idempotent + retry-safe with DLQ (VII/XIV, FR-006/007); state changes emitted via the outbox,
  single subscriber owner (XIV); `Idempotency-Key` on the hold POSTs (X); typed errors 403
  (authority)/409 (hold already active/lifted)/404/422; `/v1`; timestamps UTC; no PII in logs/audit
  payloads (FR-013). The erasure crypto-shred primitive (009) is reused, never re-implemented.
- **Scale/Scope:** eleven personal-data stores to cover today (nine net-new registrations + consent +
  profile); holds and erasures are low-volume but long-running and legally sensitive; export/erasure
  fan-out is bursty; the audit-reference resolution runs on every admin audit read.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. **VI** Privacy/DPDP is the core — completeness gate,
  crypto-shred erasure reconciled with append-only audit, data-subject rights honored. **II/IX**
  append-only audit/consent preserved (erasure resolves references at read time, never deletes/updates;
  asserted by an invariant). **VII/XIV** fulfilment moves off the request path to idempotent worker jobs
  with the 003 outbox relay + DLQ; each event has a single subscriber owner; state changes via the outbox.
  **IV** tenant isolation on every row + per-tenant completeness. **V** org-scoped compliance authority
  for holds enforced in the application layer. **X** typed errors, `Idempotency-Key` on hold POSTs, `/v1`,
  pagination on hold list. **XII** ports (`LegalHoldPort`, `ErasedSubjectReferencePort`) + reuse of 009's
  registry/ports; domain free of infra. **XI** OpenAPI-first; **XVII** strict TS; **XX** invariant-gated.
- [x] Gate 2 (post-design): re-checked. No constitution violations. Scope reductions (no admin UI this
  slice; manifest as a code constant rather than a DB table; resolve-on-read rather than a denormalized
  pseudonym column; reuse the outbox relay rather than a bespoke BullMQ-only path) are recorded in
  Complexity Tracking — each is a reuse/deferral, not a deviation. The append-only invariant the
  no-delete-audit gate (Art. II) depends on is strengthened, not weakened, by resolve-on-read.

## Design notes

- **data-model.md:** new `LegalHold` (subject, reason, placedBy, placed/lifted timestamps; one active per
  subject) and append-only `ErasedSubjectReference` (`(tenant, subject) → pseudonym`); extended
  `ErasureRequest` (`held`/`dead` + `heldAt`) and `DataExportRequest` (`cancelled`/`dead`); code constants
  `PERSONAL_DATA_STORES` (manifest) + `PERSONAL_DATA_EXEMPTIONS`; VOs `StoreKey`, `CompletenessReport`,
  `SubjectPseudonym`. Invariants: fail-closed coverage, audit-never-rewritten, once-per-subject erasure,
  no-cleartext-after-erasure, hold-blocks-erasure, org-scoped authority, no-silent-stall. Events listed
  below. migrations-extra adds the partial-unique active-hold index; append-only triggers untouched.
- **contracts/:** existing 009 data-rights routes reused (behavior extended — async fulfilment, new
  observable `held`/`cancelled`/`dead` states); net-new `POST /v1/legal-holds`,
  `POST /v1/legal-holds/{id}/lift`, `GET /v1/legal-holds`, `GET /v1/data-rights/completeness`. Typed
  errors 403 (authority) / 409 (hold already active/lifted) / 404 / 422; `Idempotency-Key` on hold POSTs.
  Internal: `storeKey()` on the registry contracts, `checkCompleteness` gate, worker subscribers/queues,
  audit-reference resolution. OpenAPI 3.1; `@repo/api-client` regenerated.
- **application:** `CompletenessService.check` (pure gate over manifest + registry, FR-002/014);
  `LegalHoldService.place/lift/list` (org-scoped authority via `PolicyService`; lift resumes any `held`
  erasure, FR-010/011/016); extend `DataRightsService.requestExport/requestErasure` to persist `pending`
  + `appendToOutbox` (off the request path, FR-005) and to record `held` when a hold is active; extend
  `ErasureExecutor.execute` to (a) refuse/suspend under an active hold, (b) cancel + scrub any in-flight
  export before completion (FR-015), (c) mint the `ErasedSubjectReference` pseudonym (FR-009), reusing the
  existing crypto-shred + per-eraser fan-out. `HeldErasureEscalationService.sweep` (SLA escalation,
  FR-016). All use cases free of HTTP/SQL/Redis; clock + id-gen + ports injected.
- **infrastructure:** `PrismaLegalHoldRepository` (`LegalHoldPort`), `PrismaErasedSubjectReferenceRepository`
  (`ErasedSubjectReferencePort`); the nine personal-data features each gain a `SubjectDataProvider` +
  `SubjectDataEraser` adapter (with `storeKey()`) registered against 009's `SubjectDataRegistry`; worker
  outbox subscribers for `data_rights.export_requested` / `data_rights.erasure_requested` (single-owner)
  and the scheduled held-escalation sweep, both in `apps/worker`; DLQ via `OutboxRepository.markFailed`
  (`status='dead'`) / BullMQ `removeOnFail:false`, mirrored onto the request row.
- **presentation:** thin `LegalHoldController` + `CompletenessController` under `JwtAuthGuard`; org-scoped
  compliance policy guard from the principal; class-validator DTOs (`subjectId`, `reason`);
  `Idempotency-Key` on the hold POSTs; per-route rate limits. 009's `DataRightsController` unchanged in
  signature.
- **frontend:** none in this slice — the compliance hold queue, DLQ review, and completeness dashboard
  ship with the admin compliance surface over `@repo/api-client` (TanStack Query, `@repo/ui-web`,
  `@repo/design-tokens`).
- **observability:** spans on the worker fan-out (per-provider/per-eraser), the escalation sweep, and the
  hold place/lift; redacted append-only audit records for `legal_hold.placed`/`lifted`,
  `data_rights.erasure_held`/`erasure_hold_escalated`/`request_dead_lettered`/`audit_references_resolved`;
  SLO signals — export/erasure job success/failure + retry counts, DLQ depth, held-erasure age vs. SLA,
  completeness-check pass/fail. No PII in any log or audit payload (FR-013).
- **quickstart.md:** register the nine providers/erasers, run the completeness gate (green), break it by
  removing a registration (fails, names the store), request an export and watch the worker assemble it,
  place a hold and watch an erasure suspend, lift the hold and watch it resume, complete an erasure and
  confirm the audit row survives with the subject resolved to a pseudonym and the chain still verifying.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| The store **manifest + exemptions are code constants**, not a DB table | Mirrors 026's `PURGEABLE_TABLES`/`APPEND_ONLY_TABLES`; the manifest is version-controlled (FR-014) and the check runs in `test:invariants:gate` at build time, so a forgotten store fails CI before ship | A DB-table manifest could be edited at runtime to silence a coverage gap — the opposite of fail-closed; a code constant is reviewed in the PR |
| Erased-subject references **resolved on read** via `ErasedSubjectReference`, not by rewriting `actorId` | Rewriting append-only `audit_log` would break the 025 hash chain (`verifyAuditChain`) and violate Art. II/IX | An in-place UPDATE is impossible under the append-only trigger and would destroy tamper-evidence |
| Fulfilment **reuses the 003 outbox relay** (+ optional BullMQ) rather than a bespoke export/erasure queue | The relay already gives durable claim (SKIP LOCKED), retry/backoff, and DLQ (`status='dead'`); reuse avoids a second mechanism | A net-new queue duplicates retry/DLQ logic already proven in 003 |
| **No UI** in this slice (hold queue / DLQ / completeness dashboard) | Backend + worker are the privacy-critical path; UI consumes the same routes later on the admin surface | Building admin UI now would expand the slice past the DSR-completeness/erasure core without changing the guarantee |
| In-flight export **cancelled + scrubbed inside the erasure executor** rather than a separate saga | 009 already exposes `scrubForSubject`; ordering cancel-and-scrub before `complete` is the minimal change that satisfies FR-015 fail-closed | A separate cancellation saga adds coordination state for a strictly-ordered, single-actor step |
| Held-erasure **escalates (audit + notify), never auto-lifts**, at a configurable SLA (default 30d) | Clarification fixes explicit-lift-only for legal duty; escalation prevents a silent stall (FR-016) | Auto-lifting at SLA would defeat the legal hold; no escalation would let a hold stall silently |
