# Implementation Plan: Consent & Compliance

**Feature ID:** `009-consent-compliance`
**Inputs:** `speckit-prompts/009-consent-compliance/plan.md` · spec: `specs/009-consent-compliance/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

This feature delivers CNS — an append-only consent ledger, a reusable consent-gate guard, and the
data-subject-rights use cases (export, erasure). It is the owning feature for two Article-II invariants:
"audit & consent records are append-only" and "protected personal-data flows are denied when consent is
absent."

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). React 19 for the consent capture/withdraw
  + data-rights UI surfaces (deferred to features 030/031).
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `@repo/shared-kernel` (typed errors, `Clock`, `IdGenerator`, `AuditRecordPort`). Redis + BullMQ for
  export/erasure jobs were planned; current build fulfils **inline in the API** instead. Frontend (when
  built): TanStack Query v5, React Router v7, `@repo/api-client`, `@repo/ui-web`, `@repo/design-tokens`.
- **Storage:** PostgreSQL — models `consent_record` (append-only, enforced by the 002 trigger in
  `prisma/migrations-extra/append_only.sql`), `consent_purpose`, `data_export_request`,
  `erasure_request` (`@@unique(tenant_id, subject_id)`), and `crypto_shred_key` (per-subject key
  registry). Latest-decision-per-(subject, purpose) is derived in the repo via createdAt-desc ordering
  with a deterministic id-desc tiebreak.
- **Testing:** Vitest — unit (`consent.domain.test.ts`: state derivation, expiry, evidence sanitization),
  integration (`consent.integration.test.ts`: Prisma repos, export/erasure handlers, gate end-to-end),
  invariant (`consent-ledger.invariant.test.ts`: append-only + deny-when-absent, in `test:invariants:gate`).
- **Target Platform:** api (controllers + gate guard) + inline fulfilment of export/erasure use cases.
  Worker-side async fulfilment and the web/admin UI are documented follow-ups.
- **Project Type:** SpecKit "Web application" structure (`apps/api` backend; `apps/web`/`apps/admin`
  frontend deferred). No mobile dir in this feature.
- **Performance Goals:** consent grant/withdraw and gate evaluation p95 < 150 ms; export fulfilled < 24 h,
  erasure completed < 7 days; ledger write throughput sized for registration bursts.
- **Constraints:** tenant isolation (IV) on every consent/export/erasure row; consent gate (VI) is the
  deny-when-absent enforcement point; append-only audit + consent (II/IX); typed errors 403/404/409/422;
  `/v1`. (`Idempotency-Key` on the write POSTs was planned; current build coalesces retries
  application-side — see Complexity Tracking.)
- **Scale/Scope:** every registered subject holds one ledger entry per purpose-decision over time
  (history grows, never shrinks); export/erasure are low-volume but long-running and must be
  exactly-once-effective (erasure is once-per-subject, idempotent on retry).

## Constitution Check

- [x] Gate 1 (pre-research): no violations. VI Privacy/Consent/DPDP (core); XVIII Boundary Validation
  (evidence sanitized before append); II/IX append-only consent ledger; IV tenant isolation on every row;
  V resource-scoped authz (a person reads/acts only on their own consent/exports/erasures); X typed
  errors (403 consent_required / 409 invalid-transition + subject-erased / 404 not-found / 422
  validation); VII reliable async (export/erasure use cases, fulfilled inline pending worker move); XII
  clean/hexagonal (`ConsentLedgerPort`, `CryptoShredPort`, `SubjectDataProvider/Eraser`, no infra in
  domain); XI OpenAPI-first; XVII strict TS.
- [x] Gate 2 (post-design): re-checked. Two deviations recorded below (inline fulfilment, idempotency
  coalescing) — both behavior-preserving and documented as follow-ups; no other deviations.

## Design notes

- **data-model.md:** entities `ConsentRecord` (subject, purpose, basis, granted, createdAt,
  wordingVersion, sanitized evidence, tenantId, purgeAfter), `ConsentPurpose`, `DataExportRequest`,
  `ErasureRequest`, `CryptoShredKey`; VOs `LegalBasis`, `PurposeDef`/`PurposeKey`, `ConsentDecision`
  (granted boolean), `WordingVersion`; invariants — append-only (no UPDATE/DELETE; DB trigger),
  latest-entry-wins consent state, deny-when-absent, erasure-once-per-subject, no-raw-PII-in-ledger;
  events `ConsentGranted`, `ConsentWithdrawn`, `DataExportRequested`, `ErasureRequested`,
  `ErasureCompleted` (realized today as append-only `AuditRecord`s). Tenant-aware index on
  `(tenant_id, subject_id, purpose, created_at)`; migrations-extra registers the append-only trigger and
  a `purge_after >= created_at + 7 days` safety-delay check.
- **contracts/:** REST routes — `GET /v1/consent-purposes`, `GET /v1/consents/me`, `POST /v1/consents`,
  `POST /v1/consents/{purpose}/withdraw`, `POST /v1/data-rights/exports`,
  `GET /v1/data-rights/exports/{id}`, `POST /v1/data-rights/erasures`,
  `GET /v1/data-rights/erasures/{id}`; typed errors (403 consent_required, 409 invalid transition /
  subject-erased, 404 not-found, 422 validation); regenerate `@repo/api-client`.
- **application:** use cases `ConsentService.record` (grant/withdraw), `ConsentService.isGranted` (backs
  the gate), `ConsentService.listMine` / `listPurposes`, `DataRightsService.requestExport/getExport`,
  `requestErasure/getErasure`, plus job-side `ExportFulfiller.fulfill` and `ErasureExecutor.execute`. Each
  validates preconditions, writes through the ports in a short transaction, sanitizes evidence, and writes
  an append-only audit record; use cases are free of HTTP/SQL/Redis (clock + id-gen injected).
- **infrastructure:** `PrismaConsentRepository` implements `ConsentLedgerPort` (append-only, never
  updates), `ConsentPurposeRepository` (idempotent seed of `DEFAULT_PURPOSES`), export/erasure repos;
  `CryptoShredService` realizes `CryptoShredPort` (per-subject key + key-destruction); `AccountPiiAdapter`
  + `ConsentDataProvider` + `ExportArtifactEraser` contribute/scrub subject data via the
  `SubjectDataRegistry`. (Planned BullMQ queues `consent.export`/`consent.erasure` with SKIP LOCKED +
  DLFQ and a short-TTL Redis cache of current consent are deferred follow-ups.)
- **presentation:** thin `ConsentController` + `DataRightsController`; class-validator DTOs; a reusable
  `ConsentGateGuard` + `@RequiresConsent(purpose)` decorator other features apply to gate protected flows
  (returns 403 consent_required naming the missing purpose); `JwtAuthGuard` + principal-scoped ownership
  (a subject acts only on their own records); per-route rate limits.
- **frontend:** apps/web consent capture/withdrawal + "My data" view, apps/admin read-only data-rights
  queue — deferred to features 030/031.
- **observability:** append-only audit records for consent.granted/withdrawn,
  data_rights.export_requested, data_rights.erasure_requested/erasure_completed; log fields carry
  subject-ref/purpose/decision — never the personal data.
- **quickstart.md:** run api, register a subject (008), grant consent for a purpose, attempt a gated flow
  before/after consent (deny→allow), withdraw and observe immediate deny, then request an export and an
  erasure and watch them complete.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Export/erasure fulfilment runs **inline in the API** (single-process) instead of a worker outbox-subscriber | Keeps the slice shippable before the queue wiring (003) is consumed here; the same fulfiller/executor a worker would call is used | A full BullMQ worker path adds infra without changing observable behavior for this MVP; documented follow-up |
| Write idempotency is **coalesced application-side** (in-flight export reuse; erasure `@@unique(tenant_id, subject_id)` race-safe resume) rather than via an `Idempotency-Key` header store | Achieves exactly-once-effective behavior for the two destructive/expensive operations with the existing schema | A generic Idempotency-Key middleware is broader than needed here; the unique index + in-flight check already prevent duplicate snapshots/erasures |
| Field-level PII encryption under the crypto-shred key is deferred | Key-destruction + pseudonymize/tombstone already makes cleartext unrecoverable for the current data set | Full envelope encryption is larger scope; current primitive satisfies SC-005 and the erasure↔audit coexistence |
