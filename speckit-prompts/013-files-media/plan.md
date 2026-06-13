Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build a `media` module organized by business capability (Art. XII), behind an `ObjectStoragePort` + a
CDN/delivery port + a `MalwareScanPort`, so the API never proxies large media (§16, Art. VII/IX).
Signed direct-to-storage upload URLs and signed, time-limited delivery URLs; magic-byte content-type
verification; an asynchronous AV/malware scan with quarantine-until-clean; thumbnail/transcode jobs;
and a shared upload UI component in `@repo/ui-*`.

Constitution Check (Gate 1 — pre-Phase 0): confirms compliance with Art. VII (idempotent, retry-safe,
DLQ-backed scan/transcode jobs; outbox for `MediaAvailable`/`MediaQuarantined`), Art. IX (Prisma CRUD +
soft-delete; raw SQL only for queue picking / hot lookups; no proxying of bytes), Art. IV (every asset
carries `tenant_id`, tenant-filtered, no cross-tenant path), Art. V (resource-scoped owner checks in the
application layer; rate-limited signing endpoints; no signed URLs or secrets in logs), Art. VI
(consent-gate personal-data uploads), Art. X (typed errors 403/409/422; `Idempotency-Key` on register),
Art. XI (OpenAPI-first), Art. XIII (scan/transcode latency + failure signals), Art. XIV (single
subscriber per emitted event). Re-run the identical check at Gate 2 (post-Phase 1) and record any
deviation in Complexity Tracking.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); upload UI component is React 19 / RN New Arch.
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis + BullMQ, @nestjs/swagger,
  Zod (boundary validation of scan-provider callbacks), an object-storage + CDN SDK behind a port, a
  malware-scan provider behind a port, a magic-byte/content-type sniffer, an image/thumbnail + video
  transcode toolchain behind a port; `@repo/ui-web`/`@repo/ui-native` + TanStack Query v5 for the
  upload component.
- Storage: PostgreSQL — `media_asset`, `upload_authorization`, `scan_result`, `derived_asset` models;
  raw SQL for `FOR UPDATE SKIP LOCKED` queue picking and hot asset-state lookups; object bytes live in
  object storage, never in Postgres.
- Testing: Vitest — unit (lifecycle state machine, content-type verifier, signing/expiry rules),
  integration (Prisma repos, raw-SQL picker, storage/scan/transcode adapters against fakes), contract
  (OpenAPI + regenerated `@repo/api-client`, plus Zod schema for the scan callback), async (scan/transcode
  idempotency, retry/backoff, DLQ, quarantine-until-clean, missed-tick alarms), load (signing-endpoint p95).
- Target Platform: api (signing + lifecycle) + worker (scan/transcode/thumbnail modes); shared UI lib.
- Project Type: SpecKit "Web application" structure — `apps/api` + `apps/worker` + `packages/*`; this
  is a backend-first feature that ships a shared upload component into `@repo/ui-web`/`@repo/ui-native`
  (the 4-app monorepo extension), but adds no new app shell of its own.
- Performance Goals: p95 upload-authorization and delivery-link issuance < 300 ms (no bytes through the
  API); 99% of clean uploads < 200 MB available within 5 min; transcode/thumbnail off the request path.
- Constraints: tenant isolation (IV) on every asset; consent gate (VI) on personal-data uploads;
  append-only audit (II/IX) on quarantine/delete/scan-outcome; `Idempotency-Key` (X) on register-upload;
  pagination + `/v1` (X); signed URLs short-lived (default 15 min) and never logged; never proxy media (§16).
- Scale/Scope: assets to ~5 GB each (video), thousands of uploads/day/tenant; quarantine retained per
  retention policy; thumbnails for all visual files, transcode behind a [NEEDS CLARIFICATION] flag.

Design notes:
- data-model.md: `MediaAsset` aggregate (lifecycle: PendingUpload → Scanning → Available | Quarantined,
  plus Deleted) + VOs `MediaType`, `ByteSize`, `ContentChecksum`, `StorageKey`; `UploadAuthorization`,
  `ScanResult`, `DerivedAsset` entities; invariant "asset never Available before clean scan +
  content-type match"; events `MediaUploaded`, `MediaAvailable`, `MediaQuarantined`, `MediaDeleted` via
  outbox. Prisma models with `tenant_id` + tenant-aware indexes; soft-delete default; migrations(+extra
  none new — reuse 002 conventions).
- contracts/: REST in OpenAPI 3.1 — `POST /v1/media/uploads` (register intent → signed upload URL,
  Idempotency-Key), `POST /v1/media/uploads/:id/complete` (mark sent, enqueue scan), `GET /v1/media/:id`
  (state + metadata), `GET /v1/media/:id/download` (issue signed delivery URL), `DELETE /v1/media/:id`,
  and the provider scan-callback route (Zod-validated, signature-verified, replay-safe). Typed errors:
  403 consent/authorization, 409 invalid-state-transition (e.g. complete before register, download while
  quarantined), 422 type/size validation; regenerate `@repo/api-client`.
- application: use cases `RegisterUpload`, `CompleteUpload`, `IssueDeliveryLink`, `VerifyContentType`,
  `RecordScanResult`, `GenerateDerivedAssets`, `DeleteAsset`; transactional boundaries wrap state +
  outbox writes; emit events via outbox; no HTTP/SQL/storage SDK in use cases (Art. III).
- infrastructure: Prisma repos implementing domain ports; `ObjectStoragePort` (signed PUT/GET) + CDN
  delivery adapter; `MalwareScanPort` adapter; magic-byte sniffer adapter; transcode/thumbnail adapter;
  BullMQ queues `media.scan`, `media.transcode`, `media.thumbnail` with retry/backoff + DLQ + missed-tick
  alarms; raw-SQL `SKIP LOCKED` picker; Redis only for idempotency/locks (never source of truth, Art. VIII).
- presentation: thin controllers; DTOs validated by global ValidationPipe; tenant-scope + ownership
  guards; `Idempotency-Key` on register/complete POSTs; rate-limit signing routes; never log signed URLs.
- frontend: a reusable upload component in `@repo/ui-web` + `@repo/ui-native` (direct-to-storage PUT,
  progress, retry, type/size pre-check, available/quarantined states) over `@repo/api-client` via
  TanStack Query; design-system styled; localized; a11y (keyboard, SR-announced upload status, reduced-motion).
- observability: spans for sign/complete/scan/transcode; log fields asset id + tenant + state + scan
  outcome (no URLs/PII); SLO signals scan latency, transcode latency, scan-failure/quarantine rate, DLQ depth.
- quickstart.md: register an upload, PUT bytes to storage, run the scan worker, watch the asset flip to
  Available, then fetch a signed delivery link end-to-end.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check at both gates.
