# Tasks: Consent & Compliance

**Feature ID:** `009-consent-compliance` · plan: `specs/009-consent-compliance/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built
> (`apps/api/src/modules/consent`).

## Phase 1 — Setup
- [x] T001 [setup] Create `modules/consent` clean-layer skeleton (domain / application / infrastructure /
  presentation), `consent.tokens.ts` (CONSENT_LEDGER, CONSENT_PURPOSE_REPOSITORY, CRYPTO_SHRED,
  DATA_EXPORT_REPOSITORY, ERASURE_REPOSITORY), `consent.module.ts`.

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma models `ConsentRecord` (+`wordingVersion`, `purgeAfter`), `ConsentPurpose`,
  `DataExportRequest`, `ErasureRequest` (`@@unique(tenant_id, subject_id)`), `CryptoShredKey`; tenant
  index `(tenant_id, subject_id, purpose, created_at)`; register append-only trigger + purge safety-delay
  in `migrations-extra/append_only.sql`; update test-harness TRUNCATE list. (CNS, FR-001/009/013)
- [x] T011 [test] Invariant test: DB trigger blocks UPDATE/DELETE on `consent_record`; tenant scoping;
  erasure once-per-subject unique. (`consent-ledger.invariant.test.ts`)

## Phase 3 — Domain (pure)
- [x] T020 [domain] `consent-state.ts` (`LedgerEntry`, `ConsentStatus`, `deriveStatus` = latest-wins +
  expiry, FR-004/014); `purpose.ts` (`LEGAL_BASES`, `PurposeDef`, `DEFAULT_PURPOSES` launch catalogue,
  FR-013); `evidence.ts` (`sanitizeEvidence` — one-way-hash PII keys + bounded blob, FR-008/011);
  `errors.ts` (`UnknownPurposeError`, `NothingToWithdrawError`, `SubjectErasedError`); `ports.ts`
  (`ConsentLedgerPort`, `ConsentPurposeRepository`, `DataExportRepository`, `ErasureRepository`,
  `CryptoShredPort`, `SubjectDataProvider`, `SubjectDataEraser`).
- [x] T021 [test] Domain unit tests: `deriveStatus` absent/granted/withdrawn/expired; evidence
  sanitization hashes PII and clips oversized blobs. (`consent.domain.test.ts`)

## Phase 4 — Application (use cases)
- [x] T030 [app] `ConsentService` — `record` (grant/withdraw → append + audit; reject withdraw-when-not-
  granted; reject if subject erased), `isGranted` (gate backing; erased ⇒ false), `listMine`,
  `listPurposes` (idempotent seed). (FR-001/002/003/004/005/006/010)
- [x] T031 [test] Use-case unit tests (clock + id-gen injected; deterministic). Covered by domain +
  integration suites.
- [x] T032 [app] `DataRightsService` — `requestExport` (coalesce in-flight; audit; inline fulfil),
  `requestErasure` (once-per-subject; race-safe resume; audit; inline execute), `getExport`/`getErasure`
  (ownership-scoped). (FR-007/008/009/010)
- [x] T033 [test] Data-rights tests: export returns complete copy; erasure renders data unrecoverable +
  preserves audit/consent; retry of a failed erasure resumes. (integration)
- [x] T034 [app] `ExportFulfiller` (fan out registered `SubjectDataProvider`s → snapshot, persist
  result/failure) and `ErasureExecutor` (destroy crypto-shred key → run each `SubjectDataEraser` →
  complete + audit; idempotent). (FR-007/008)
- [x] T035 [test] Fulfiller/executor tests: export completeness; erasure idempotency; failure persisted
  as status=failed. (integration)
- [x] T036 [app] `SubjectDataRegistry` — features register their `SubjectDataProvider` + `SubjectDataEraser`
  at module init (consumed by 010+). 
- [x] T037 [test] Registry wiring exercised via export/erasure integration tests.

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaConsentRepository` (`ConsentLedgerPort` append-only + `ConsentPurposeRepository`
  idempotent seed + export/erasure repos; deterministic latest via createdAt-desc, id-desc);
  `CryptoShredService` (`CryptoShredPort`: ensureKey/destroyKey/isErased); `AccountPiiAdapter` +
  `ConsentDataProvider` (export providers); `ExportArtifactEraser` (scrub completed export snapshots).
- [x] T041 [test] Integration tests against local Postgres: append-only repo + trigger; seed idempotency;
  crypto-shred destroy + isErased; export/erasure repos. (`consent.integration.test.ts`)

## Phase 6 — Presentation
- [x] T050 [api] `ConsentController` (`GET /v1/consent-purposes`, `GET /v1/consents/me`,
  `POST /v1/consents`, `POST /v1/consents/{purpose}/withdraw`) + `DataRightsController`
  (`POST/GET /v1/data-rights/exports[/{id}]`, `POST/GET /v1/data-rights/erasures[/{id}]`); class-validator
  DTOs; `JwtAuthGuard` + principal-scoped ownership; per-route `@RateLimit`; OpenAPI tags. (Art. X/XI)
- [x] T051 [test] Contract/e2e: 201 record, 200 withdraw, 202 export/erasure, 404 cross-subject access,
  409 nothing-to-withdraw / subject-erased. (integration)
- [x] T052 [api] Reusable `ConsentGateGuard` + `@RequiresConsent(purpose)` decorator — 403
  consent_required (naming the missing purpose) when the principal lacks valid consent. (FR-005)
- [x] T053 [test] Gate test: deny-when-absent (403) → grant → allow; withdraw → immediate deny. (invariant
  + integration)

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Register `ConsentModule` (exports `ConsentService`, `ConsentGateGuard`,
  `SubjectDataRegistry`); 010 registers `UserProfilePiiAdapter` + `contact_details` purpose; gate reused
  by 021/030.

## Post-merge hardening (adversarial review — 5 dims × 2 skeptics)
- [x] T070 [fix] CRITICAL: erasure left cleartext PII in completed export snapshots → `ExportArtifactEraser`
  scrubs them on erasure.
- [x] T071 [fix] HIGH: un-retryable failed erasure → `requestErasure` resumes any non-completed prior
  request via the idempotent executor.
- [x] T072 [fix] HIGH: raw PII in ledger evidence → `sanitizeEvidence` one-way-hashes PII keys + bounds the
  blob before append.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 **Append-only consent ledger:** `consent_record` rows are never updated or deleted (DB trigger
  rejects both); a change of mind is a new row. (FR-002, SC-001)
- [x] INV-2 **Deny-when-absent:** a consent-gated flow is refused (403 consent_required) whenever the
  latest decision for its purpose is absent, withdrawn, or expired — and for an erased subject. (FR-005,
  SC-002/006)
- [x] INV-3 **Erasure preserves audit/consent:** erasure renders personal data unrecoverable while the
  append-only consent + audit history is retained intact. (FR-008, SC-005)
