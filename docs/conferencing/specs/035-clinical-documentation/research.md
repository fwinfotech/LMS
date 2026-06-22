# Phase 0 Research: Tele-therapy Clinical Documentation (035)

The key design decisions actually taken for the SHIPPED feature, each with the rationale and the alternative rejected. Grounded in [plan.md](./plan.md), the merged module under `apps/api/src/clinical/`, the frozen shared catalogs in `packages/shared/src/`, and the Prisma models in `packages/database/prisma/schema.prisma`. The five binding invariants (INV-1…INV-5 in [spec.md](./spec.md)) are the input; these R-items are the technical resolutions the data-model, contracts, and quickstart build on.

Conventions reused from the scaffold (so they are not rediscovered):

- Audit emission: a `*_ACTIONS` registry in `@repo/shared/src/audit.ts` + typed constructors in `apps/api/src/audit/*-events.ts`; the API `AuditRecorder.KNOWN_ACTIONS` allowlist MUST include the new registry or every emit throws "Unknown audit action".
- Object storage: `OBJECT_STORAGE_PORT` + `FilesystemObjectStorageAdapter` (`apps/api/src/recording/object-storage.port.ts`), AES-256-GCM under `RECORDING_ENC_KEY`, filesystem-fallback in dev/tests (the 008/033 precedent).
- Append-only ledgers: `audit_append_only()` BEFORE UPDATE/DELETE triggers in `migrations-extra/append_only.sql` (the `consent_record` / `crisis_event` / `ai_transcription_event` precedent).
- Authorization: global `AuthGuard` → `PermissionsGuard` (`@RequirePermission` against `ROLE_PERMISSIONS`, `@OrgScoped` binds `:orgId`); default-deny is the mechanism.
- Server-authoritative sweepers: `@Cron` gated by an env flag, disabled under tests, covered by direct invocation (Article X).

---

## R1 — A NEW module (`ClinicalModule`), a 031/033 sibling — not an extension of Consent/Transcription/Crisis

**Decision.** Ship a NEW `ClinicalModule` (`apps/api/src/clinical/`) that OWNS the clinical-documentation domain. It imports ONLY `[AuthModule, RbacModule, AuditModule]`; nothing imports it. It contributes its own append-only ledgers, encrypted blobs, retention sweeper, frozen catalogs, and `@OrgScoped` admin API.

**Rationale.** Clinical records are a distinct domain with their own version chain, encryption namespace, and retention rule — bolting them onto ConsentModule or TranscriptionModule would entangle unrelated lifecycles. Importing only Auth/Rbac/Audit keeps the dependency graph ACYCLIC (no cycle: clinical imports no consumer, no consumer imports clinical).

**Alternatives rejected.** (a) Extend ConsentModule — rejected: consent is data-subject permission state, not clinician-authored documents; different lifecycle + retention. (b) A shared "records" mega-module — rejected: violates single-domain ownership and risks a cycle.

---

## R2 — No `@Public` participant plane: all surfaces are `@OrgScoped` admin routes — eliminating the request-scope trap

**Decision.** Unlike 031 (crisis) and 033 (transcription), there is NO `@Public` participant surface — clinical records are practitioner-authored. EVERY route is `@OrgScoped` over the request-scoped `TenantPrismaService`. There is no token-in-handler raw-client path on the request plane. The retention sweeper is the ONLY non-request consumer and it uses the RAW global `PrismaClient` filtered by `organizationId` (the sweeper precedent).

**Rationale.** Mixing the raw `PrismaClient` and the request-scoped tenant client in the same handler is the established request-scope trap in this repo; having no `@Public` plane removes it entirely. Tenant isolation (INV-3) is then automatic for every read/write because they all flow through `TenantPrismaService`.

**Alternatives rejected.** (a) A patient-facing self-view of their own clinical body — rejected (out of scope; bodies are clinician-only by default-deny). (b) Threading a meeting/session token into a clinical handler — rejected: reintroduces the raw-client/tenant-client mixing trap.

---

## R3 — Reuse the consent RBAC permissions (`consent:read` / `consent:manage`); body default-deny is a SERVICE-layer gate

**Decision.** Add NO new RBAC permission. Reuse `consent:read` (the metadata index/detail; Owner/Admin/Auditor) and `consent:manage` (authoring create/amend/code; Owner/Admin) from `packages/shared/src/rbac.ts`. The body read route is gated at the controller by `consent:read` but the DEFAULT-DENY decision is enforced at the SERVICE layer (`ClinicalService.readVersionBody`): the body decrypts ONLY for the authoring clinician (`record.authorAccountId === actor.accountId`) OR an actor holding `consent:manage` (Owner/Admin via `roleHasPermission(role, 'consent:manage')`); anyone else (e.g. an Auditor with `consent:read` only) is refused `403 CLINICAL_BODY_DENIED` and the refusal is audited.

**Rationale.** Reusing the consent permissions means ZERO `rbac.test.ts` churn (the 031 crisis-admin + 033 transcription precedent). The author-OR-manage body gate is a per-row, identity-relative decision (`authorAccountId`) that a static permission matrix cannot express — so it correctly lives in the service (the attendance/booking own-scope precedent), not the guard. The Auditor read-only invariant is preserved for free: `consent:read` never grants `consent:manage`, so an Auditor sees the index but never the body.

**Alternatives rejected.** (a) A new `clinical:read`/`clinical:write` permission pair — rejected: forces a `rbac.test.ts` rewrite and a new matrix surface for no behavioral gain. (b) Gating the body read at the guard by permission alone — rejected: it cannot express "the author may read regardless of role."

---

## R4 — Server-side-only scoring against a FROZEN instrument catalog; PII-free structured result

**Decision.** PHQ-9 + GAD-7 are defined as PRODUCT LAW in `packages/shared/src/clinical-instruments.ts` (item ids, the shared 4-point Likert 0..3 scale, severity bands covering the full range) — the rbac.ts shared-table precedent. The pure `scoreInstrument(id, answers)` validates every item is present exactly once, no unknown items, each value an integer in [0,3], sums to a `totalScore`, maps to a `severityBand`, and returns per-item scores. `ClinicalScoringService` Zod-validates the answer SHAPE at the boundary (`instrumentAnswerSchema`) then calls `scoreInstrument`; any invalidity → `422 CLINICAL_INSTRUMENT_INVALID` (never a silent partial score). The client NEVER sends a score. The frontends import the SAME catalog to render the questionnaire (never to score).

**Rationale.** Server-authoritative scoring (FR-001) makes the score reproducible and trustworthy; freezing the catalog as shared product law gives the API and the UI one source of truth (compile-time safe, OpenAPI-exposable). The structured result is PII-free by construction (only numbers + a band label), so it can be persisted in Postgres and audited — while the raw answers stay encrypted in the body.

**Alternatives rejected.** (a) Client-computed scores — rejected (FR-001: server-side only; untrustworthy). (b) A live/external scoring service — rejected: the instruments are small, fixed, and deterministic; an external dependency adds latency + a trust boundary for no gain. (c) Storing raw answers in a structured column — rejected: answers are the patient's clinical data → encrypt them (INV-5).

---

## R5 — ICD-10 validated against a FROZEN curated catalog (live lookup is a flagged follow-up)

**Decision.** `packages/shared/src/clinical-icd10.ts` holds a curated tele-therapy ICD-10 subset (the common F-chapter mood/anxiety/stress/trauma codes + a few Z-codes) as PRODUCT LAW. The pure `validateIcd10(code)` is an O(1) Set membership check. The service trims + uppercases + de-dupes (preserving order) then validates EVERY code; any code outside the catalog → `422 CLINICAL_ICD10_INVALID` (nothing written). A live ICD-10 lookup service is a flagged follow-up (F2) behind the same validation seam.

**Rationale.** A frozen curated subset is authoritative + offline + deterministic for the MVP vertical (tele-therapy), and shared so the frontend can render a selectable code list from the same source. Validating before any write keeps an invalid code from ever entering the chain (FR-007, Article XVII boundary validation).

**Alternatives rejected.** (a) Accepting any free-form code string — rejected: no default-deny, no contract enum, drift between API and UI. (b) Binding a live WHO/CMS ICD-10 service now — rejected: deferred (F2); adds a network dependency to a write path that must be deterministic.

---

## R6 — Append-only version chain with a MUTABLE record pointer; amend = a NEW version

**Decision.** `ClinicalRecord` is MUTABLE (its `status` + `currentVersionId` move); `ClinicalNoteVersion` is APPEND-ONLY (DB `no_update`/`no_delete` triggers). `create` writes v1; `amend` / `attachDiagnosis` APPEND `versionSequence + 1` with `supersedesVersionId` (+ `amendmentReason`) and bump `record.currentVersionId`. The original version + its blob + `contentHash` are retained immutably. `attachDiagnosis` carries the body forward unchanged (re-decrypt → re-encrypt into the new version; the `contentHash` is preserved).

**Rationale.** Clinical evidence must never be edited in place (INV-1) — an amendment is a defensible, attributable new version, the original is the legal record. A mutable record pointer over an immutable chain is the standard event-sourced-lite shape and lets reads resolve "the current version" in one indexed lookup.

**Alternatives rejected.** (a) In-place edits with a separate history table — rejected: the live row could be tampered; the DB trigger on the version row is the stronger guarantee. (b) Making `ClinicalRecord` itself append-only — rejected: the `status`/`currentVersionId` MUST move; a fully immutable record cannot advance its chain or be retention-flipped.

---

## R7 — The version-sequence race: transactional max+1 with a P2002 retry

**Decision.** `appendVersion` reads `MAX(versionSequence)` for the record, computes `nextSeq`, and attempts the insert; the `@@unique([recordId, versionSequence])` constraint makes a concurrent amend collide on Prisma `P2002`, caught and retried (up to 5 attempts) with a fresh max. Exhausting retries → `409 CLINICAL_INVALID_STATE` (please retry).

**Rationale.** Idempotency/concurrency at the data layer (Article XII): the unique constraint is the single source of truth for "no two versions share a sequence," and the bounded retry converges under contention without locking the whole record.

**Alternatives rejected.** (a) A serial/auto-increment column — rejected: it would not reset per-record and would couple sequences across records. (b) A `SELECT … FOR UPDATE` on the record for every amend — rejected: heavier than the optimistic max+1/retry; the unique constraint already guarantees correctness.

---

## R8 — Encryption-at-rest behind a PRIVATE object-storage binding; only facts + hash in Postgres

**Decision.** The free-text body + raw SCREENING answers are JSON-composed (`{ narrative, answers }`), encrypted via `OBJECT_STORAGE_PORT` (the `FilesystemObjectStorageAdapter` bound PRIVATELY in `clinical.module.ts` — NOT RecordingModule's exported binding) under the SAME `RECORDING_ENC_KEY` at the DISTINCT namespace `clinical/<org>/<recordId>/v<seq>`. Postgres stores only `storageKey` + a sha256 `contentHash` over the plaintext + the PII-free `structuredScore`. A body read decrypts in-process; a missing blob → `410 CLINICAL_BODY_UNAVAILABLE`.

**Rationale.** INV-5 + Article XIII: clinical free-text never sits in a row, log, or audit payload. Reusing the proven encrypt-at-rest adapter (the 033 transcription precedent EXACTLY) avoids new crypto; a DISTINCT key namespace keeps clinical blobs cleanly separated from recordings/transcripts. The `contentHash` in Postgres is the durable integrity proof that SURVIVES blob deletion (FR-009).

**Alternatives rejected.** (a) Encrypting a column in Postgres — rejected: bytes belong in the object store (the repo rule), and column-level encryption complicates the append-only trigger + redaction. (b) Reusing RecordingModule's exported port binding — rejected: a private binding keeps the namespace + lifecycle owned by ClinicalModule.

---

## R9 — Audit: a feature-local append-only ledger AND the global 009 hash-chained recorder, both PII-free

**Decision.** Every state change writes BOTH: (1) an append-only `ClinicalAccessEvent` row (the feature-local custody trail), and (2) a 009 `AuditRecorder` event via the typed `ClinicalEvents` constructors (`apps/api/src/audit/clinical-events.ts`). The constructors structurally EXCLUDE the body/answers/name — they carry only ids / `subjectKey` / `recordType` / `contentHash` / a PII-free `structuredScore` (totalScore + severityBand) / validated codes / a reason code. Actions: `clinical.record_created | _amended | _accessed | _access_denied | _screening_scored | _diagnosis_coded | _retention_deleted | _legal_hold_suppressed` — registered in `CLINICAL_ACTIONS` (`@repo/shared/src/audit.ts`) and spread into `AuditRecorder.KNOWN_ACTIONS`.

**Rationale.** INV-4 + Article XIV: every trust-relevant action (incl. every body access AND every refusal) is recorded twice — the local ledger gives a per-record custody view; the 009 chain gives tamper-evidence across the org. PII-freeness is enforced by the typed constructor shapes, not by hoping the scrub catches free-text.

**Alternatives rejected.** (a) Only the 009 recorder (no local ledger) — rejected: the per-record custody history (esp. after retention deletion) is the legal artifact. (b) Only the local ledger — rejected: no cross-org tamper-evident chain (Article XIV requires the 009 store). (c) Best-effort post-hoc audit — rejected: every action records inline so there is no unaudited path.

---

## R10 — Default-deny body access: author OR `consent:manage`; cross-org is NOT_FOUND; every outcome audited

**Decision.** `readVersionBody` resolves the record under the tenant client (a cross-org/foreign id is `null` → `404 CLINICAL_RECORD_NOT_FOUND`, audited `access_denied` reason `not_found_or_cross_org`). It then checks `isAuthor || hasManage`; a refusal → `403 CLINICAL_BODY_DENIED`, audited `access_denied` reason `default_deny_not_author`. A granted read appends an `ACCESSED` ledger event (with basis `AUTHOR`/`CONSENT_MANAGE`) and records `clinical.record_accessed` BEFORE returning the decrypted body. A missing blob → `410 CLINICAL_BODY_UNAVAILABLE`, audited.

**Rationale.** INV-2/INV-3/INV-4: default-deny is the posture (only the author or an Owner/Admin sees the body), cross-tenant is indistinguishable from nonexistent (Article VII), and access ALWAYS has evidentiary value so it is audited whether granted or refused.

**Alternatives rejected.** (a) Letting any `consent:read` holder (e.g. Auditor) read the body — rejected: violates default-deny (INV-2). (b) A `403` for a cross-org record — rejected: leaks existence; `404` is correct (Article VII).

---

## R11 — Server-authoritative, idempotent retention sweep; the hold delays, never cancels; evidence survives

**Decision.** `ClinicalRetentionSweeper` mirrors the 008/033 sweeper EXACTLY: a `@Cron(EVERY_MINUTE)` gated by `CLINICAL_RETENTION_SWEEP_ENABLED` (default off; tests call `sweepDueClinicalRecords()` directly). Each run: first LOG + count due+held records (`status=ACTIVE, legalHold=true, retentionDueAt<=now`) as `legal_hold_suppressed`; then claim due+unheld rows with `SELECT … FOR UPDATE SKIP LOCKED`, delete EVERY version's blob via `OBJECT_STORAGE_PORT.delete` (idempotent — a missing key is a no-op), then a GUARDED `updateMany(status: ACTIVE → RETENTION_DELETED)` (the exactly-once primitive: a re-run finds the row no longer ACTIVE-due and skips). The version rows (incl. `contentHash`), the append-only access ledger, and the record SURVIVE — only blobs are deleted (FR-009/INV-5). One `clinical.retention_deleted` audit per record carries the surviving `contentHash`.

**Rationale.** Article X (server-authoritative, bucketed by `retentionDueAt`, idempotent, missed-tick safe) + FR-009 (legal-hold-aware; the hold delays, never cancels; deletion removes media but retains evidence). The guarded `updateMany` is the same exactly-once shape as the recording/transcription sweepers.

**Alternatives rejected.** (a) Hard-deleting the version rows + ledger — rejected: destroys the evidence the `contentHash` + custody trail must preserve. (b) Cancelling deletion permanently on a hold — rejected: a hold delays; once lifted the record becomes due again. (c) In-request synchronous deletion — rejected: must be server-authoritative + bucketed (Article X).
