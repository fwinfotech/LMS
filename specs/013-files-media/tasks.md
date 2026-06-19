# Tasks: Files & Media

**Feature ID:** `013-files-media` · plan: `specs/013-files-media/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Tasks reflect what was ACTUALLY built.

## Phase 1 — Setup
- [x] T001 [setup] Add `modules/media` skeleton (domain / application / infrastructure / presentation),
  module + DI tokens (`MEDIA_ASSET_REPOSITORY`, `OBJECT_STORAGE`, `CONTENT_VERIFIER`, `MALWARE_SCAN`).

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma `media_asset` model — `tenant_id`, `owner_id`, `intent_key`, `filename`,
  `declared_type`, `actual_type`, `size_bytes`, unique `storage_key`, `state`, `scan_result`, soft-delete;
  `@@unique([tenantId, intentKey])` + `@@index([tenantId, ownerId])`. Update test-harness TRUNCATE list. (MED)
- [x] T011 [test] Integration: register persists pending + `intentKey` idempotency yields one asset (FR-001/010).

## Phase 3 — Domain (pure)
- [x] T020 [domain] `MediaAsset` aggregate — 5-state lifecycle, `register`/`beginProcessing`/`resolve`/
  `markDeleted`; events `MediaUploadRegistered`/`MediaAvailable`/`MediaQuarantined`/`MediaDeleted`. (MED, SEC)
- [x] T021 [domain] Upload policy: type allow-list + per-type max size (`validateUpload`). (MED)
- [x] T022 [domain] Typed errors: `MediaNotFoundError` (404), `MediaNotOwnerError` (403),
  `MediaNotDeliverableError` (409 via InvalidStateTransitionError). (SEC)
- [x] T023 [domain] Domain ports: `ObjectStoragePort`, `ContentTypeVerifierPort`, `MalwareScanPort`,
  `MediaAssetRepository`.
- [x] T024 [test] Domain unit — lifecycle (pending→available on clean+match; quarantine on mismatch;
  quarantine on infected; transient error stays scanning) + allow-list/size enforcement.

## Phase 4 — Application (use cases)
- [x] T030 [app] `MediaService` — `register` (validate → idempotent-by-intent → sign upload → persist +
  audit), `complete` (beginProcessing → verify → scan → resolve → save), `get`, `getDownload`
  (available-only → 15m signed link + audit), `remove`; resource-ownership check via PolicyService. (MED, SEC)
- [x] T031 [test] Use-case behavior covered by integration tests (clock + ids injected, deterministic).

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaMediaAssetRepository` — create/save wrap asset write + outbox emit in one tx;
  `findById`/`findByIntent` tenant-filtered. (MED)
- [x] T041 [infra] Local stand-in adapters: `LocalObjectStorage` (signed PUT/GET), `TrustingContentVerifier`,
  `CleanMalwareScan` (real S3/CDN/AV swap behind the same ports).
- [x] T042 [infra] `MediaAvailabilityAdapter` implementing 012's `MediaAvailabilityPort`.
- [x] T043 [test] Integration against local Postgres — available-after-clean-scan yields a delivery link;
  type-mismatch + infected quarantined and never delivered; cross-tenant access refused; availability adapter.

## Phase 6 — Presentation
- [x] T050 [api] `MediaController` (`@Controller media`, JwtAuthGuard) — POST `/uploads` (201, rate-limited
  60/60), POST `/:id/complete` (200), GET `/:id`, GET `/:id/download`, DELETE `/:id` (204); `RegisterUploadDto`
  validated by the global pipe; OpenAPI tags. (MED)
- [x] T051 [test] Route behavior asserted via the service integration suite (controller is a thin pass-through).

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Register `MediaModule` (imports AuthModule; binds repo + storage/verifier/scanner);
  export `MediaService` + `MediaAvailabilityAdapter`.
- [x] T061 [wire] Rebind 012 `LessonsModule.MEDIA_AVAILABILITY` to `MediaAvailabilityAdapter` so the
  no-publish-with-unavailable-asset rule is enforced against real asset state.

## Deferred (documented follow-ups, not in this slice)
- [ ] T070 Async scan/transcode/thumbnail as DLQ-backed BullMQ jobs + provider scan-callback route.
- [ ] T071 Real object-storage/CDN + malware-scan provider adapters behind the existing ports.
- [ ] T072 Consent-gate PII uploads (→ feature 018).
- [ ] T073 Derived assets (thumbnails / transcode renditions) + shared upload UI component.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 NO DELIVERY BEFORE AVAILABLE: a pending/scanning/quarantined/deleted asset never yields a
  delivery link (`media-delivery.invariant.test.ts`).
- [x] INV-2 TENANT/OWNER ISOLATION: assets are invisible across organizations and to non-owners
  (Art. IV/V) (`media-delivery.invariant.test.ts`).
