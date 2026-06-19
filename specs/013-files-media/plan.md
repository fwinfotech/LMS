# Implementation Plan: Files & Media

**Feature ID:** `013-files-media`
**Inputs:** `speckit-prompts/013-files-media/plan.md` · spec: `specs/013-files-media/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). (Spec'd upload UI component for
  React 19 / RN New Arch is deferred — see Complexity Tracking.)
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), `@nestjs/swagger`, `class-validator`
  for boundary DTOs, `@repo/shared-kernel` (AggregateRoot, typed errors, Clock, IdGenerator,
  AuditRecordPort), `@repo/jobs` (transactional outbox). Object-storage/CDN, content-type verification,
  and malware scanning all sit behind domain ports with local stand-in adapters in this slice.
- **Storage:** PostgreSQL — single `media_asset` model (lifecycle state + scan outcome folded into
  columns; no separate `scan_result`/`derived_asset` tables in this slice). Object bytes live in object
  storage, never in Postgres. No raw SQL added — Prisma CRUD only (Art. IX).
- **Testing:** Vitest — unit (lifecycle state machine, upload allow-list/size policy), integration
  (Prisma repo + service against local Postgres: register/complete/quarantine/cross-tenant + the 012
  availability adapter), invariant (no-delivery-before-available; cross-org/non-owner isolation).
- **Target Platform:** api (signing + lifecycle resolution). Worker scan/transcode modes were planned
  but the scan runs inline in the complete step in this slice (see Complexity Tracking).
- **Project Type:** SpecKit "Web application" structure — `apps/api` + `packages/*`. Backend-first
  feature; the planned shared upload component for `@repo/ui-web`/`@repo/ui-native` is deferred.
- **Performance Goals:** p95 upload-authorization and delivery-link issuance fast (no bytes through the
  API — only a signed-URL round trip); clean type-matching uploads become available as soon as the
  complete step resolves.
- **Constraints:** tenant isolation (IV) on every asset (`tenant_id`, tenant-filtered repo reads,
  resource-ownership policy); signed URLs short-lived (default 15 min TTL) and never logged; append-only
  audit (II/IX) on upload-register and download-link-issue; `/v1`; bytes never proxied (§16, FR-002).
- **Scale/Scope:** assets up to ~2 GB (video allow-list ceiling), thousands of uploads/day/tenant;
  thumbnails/transcode and consent-gating deferred.

## Constitution Check

- [x] Gate 1 (pre-research): no blocking violations; deviations recorded below.
- [x] Gate 2 (post-design): re-checked — deviations (worker, UI, consent gate, derived assets) are
  documented and tracked as follow-ups.

Compliance summary:
- **Art. VII (async/events):** state changes (`MediaUploadRegistered`, `MediaAvailable`,
  `MediaQuarantined`, `MediaDeleted`) emitted via the transactional outbox in the same tx as the state
  write. *Deviation:* the scan runs inline in `complete` rather than as a DLQ-backed BullMQ job.
- **Art. IX:** Prisma CRUD + soft-delete; no proxying of bytes; no raw SQL.
- **Art. IV:** every asset carries `tenant_id`; all repo reads are tenant-filtered; no cross-tenant path.
- **Art. V:** resource-scoped owner checks in the application layer (`PolicyService.canManageResource`);
  signing endpoint rate-limited (60/60s); signed URLs/secrets never logged.
- **Art. X:** typed errors 403 (not owner) / 409 (not deliverable, via InvalidStateTransitionError) /
  422 (type/size validation). *Deviation:* `Idempotency-Key` is realized as a body `intentKey` + unique
  `(tenant, intent_key)` rather than the header mechanism.
- **Art. XI:** routes in OpenAPI via `@nestjs/swagger`; `@repo/api-client` regenerable.
- **Art. XII / III:** clean layers; pure domain aggregate; thin controller; infra behind ports.
- **Art. XIV:** single subscriber per emitted event (no consumer added in this slice beyond outbox).
- **Art. VI:** consent gate deferred to 018.

## Design notes

- **data-model.md:** `MediaAsset` aggregate with a 5-state lifecycle (pending → scanning →
  available | quarantined, plus deleted); scan outcome and actual type captured on the asset.
  `resolve(actualType, scan, now)` is the terminal-state transition (idempotent once terminal). Events
  via outbox. Single Prisma model with `tenant_id`, `@@unique([tenantId, intentKey])`,
  `@@index([tenantId, ownerId])`, unique `storage_key`, soft-delete column.
- **contracts/:** REST in OpenAPI 3.1 — `POST /v1/media/uploads` (register intent → signed upload URL),
  `POST /v1/media/:id/complete` (verify + scan → resolve state), `GET /v1/media/:id` (state + metadata),
  `GET /v1/media/:id/download` (signed delivery URL, available-only), `DELETE /v1/media/:id`. Typed
  errors: 403 not-owner, 409 not-deliverable, 422 type/size validation. *(No provider scan-callback
  route in this slice — scan is inline; the callback is a follow-up.)*
- **application:** `MediaService` orchestrating ports — `register`, `complete`, `get`, `getDownload`,
  `remove`. Transactional boundaries (state + outbox) live in the repository; the service stays free of
  HTTP/SQL/storage SDK (Art. III). Idempotent register via `findByIntent`.
- **infrastructure:** `PrismaMediaAssetRepository` implementing the domain port (create/save wrap the
  asset write + outbox append in one tx); `LocalObjectStorage` (signed PUT/GET stand-in),
  `TrustingContentVerifier` (returns declared type until a real magic-byte sniffer is wired),
  `CleanMalwareScan` (reports clean until a real scanner is wired), `MediaAvailabilityAdapter`
  implementing 012's `MediaAvailabilityPort`.
- **presentation:** thin `MediaController` under `JwtAuthGuard`; DTO validated by the global
  ValidationPipe; rate-limit on the register route; resource-ownership enforced in the service.
- **frontend:** deferred — the planned reusable upload component for `@repo/ui-web`/`@repo/ui-native`
  is not built in this slice.
- **observability:** audit records on register + download-link-issue (no URLs/PII logged). SLO signals
  (scan latency, quarantine rate, DLQ depth) become meaningful once the async scan worker lands.
- **quickstart.md:** register an upload, PUT bytes to the signed URL, call complete to verify + scan,
  watch the asset flip to available, then fetch a signed delivery link — end-to-end.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Scan/verify run inline in `complete` (not a DLQ-backed BullMQ job) | Keeps the slice shippable with deterministic tests against local Postgres; ports keep the seam for a worker swap | A full worker pipeline adds Redis/BullMQ surface for a stand-in scanner; deferred until a real AV provider is wired |
| Local stand-in adapters (storage/CDN/verifier/scanner) | Real S3/CDN/AV providers are an implementation detail; ports isolate them | Wiring real providers now would block the lifecycle behind external infra and credentials |
| `intentKey` body field + unique `(tenant, intent_key)` instead of `Idempotency-Key` header | Idempotency must survive across the multi-step upload, keyed to the stored asset | The header mechanism is request-scoped and doesn't naturally tie to the persisted asset |
| Scan result + lifecycle folded into `media_asset` columns (no `scan_result`/`derived_asset` tables) | One scan outcome per asset in this slice; simpler aggregate | Separate tables add joins with no current consumer; derived assets are deferred |
| Shared upload UI component deferred | Backend-first slice; UI lands with the web/mobile experiences (030/032) | Building UI now duplicates work before the API contract stabilizes |
| Consent-gate of PII uploads deferred to 018; derived assets (thumbnails/transcode) deferred | Out of the MVP delivery path; flagged [NEEDS CLARIFICATION] in the spec | Implementing speculatively risks rework once requirements are clarified |
