# Implementation Plan: Mobile Offline Content Download

**Feature ID:** `050-mobile-offline-download`
**Inputs:** `speckit-prompts/050-mobile-offline-download/plan.md` · spec: `specs/050-mobile-offline-download/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 for tooling); React 19 / React Native New
  Architecture for the app. This slice is **apps/mobile heavy**; the only server change is one small,
  read-only support endpoint on `apps/api`.
- **Primary Dependencies:** bare React Native (New Arch), `@react-navigation/native-stack` v7, TanStack
  Query v5, `@repo/ui-native` + `@repo/design-tokens`. On device: `react-native-fs` (or the platform
  `RNFS`-equivalent) behind a `FileSystemPort`; AsyncStorage behind the existing `KeyValueStore` port
  (032's `createMemoryStore` default replaced by an `AsyncStorageStore` binding); `react-native-keychain`
  behind an `EncryptedStore` port for at-rest protection (Art. V). On API: NestJS 11, Prisma 7
  (@prisma/adapter-pg) reused read-only — the download-index endpoint composes **012's lesson curriculum
  content blocks** (the `assetKey` references) with **013's `GET /v1/media/:id/download`** signed-link
  issuance; no new server domain module. The device replays completions into **016's existing idempotent
  `POST /v1/courses/:courseId/lessons/:lessonId/complete`** exactly as 032 already does.
- **Storage:** PostgreSQL is **unchanged** — 012/013/016 own all server data; no new table, no migration.
  On the device: (1) downloaded bytes live on the app sandbox filesystem under a per-learner directory
  (`downloads/<learnerId>/<lessonId>/<itemId>`), addressed via the `FileSystemPort`; (2) a download index
  JSON under key `lumen.offline.downloads` (`DownloadedLesson[]` with per-item state + sizes + validation
  timestamps); (3) the offline completion queue under the existing key `lumen.offline.completions`
  (032's `PendingCompletion[]`), now bound to **real AsyncStorage** so it actually survives a restart.
  Both on-device stores are derived, reconcilable caches (Art. VIII) — never the source of completion
  authority.
- **Testing:** Vitest — unit (pure download-manager core: `planIndex`, `nextItem`, `markItemDone`,
  `lessonAvailable`, `budgetRemaining`, `evictable`, `markStale` — asserting "available only when all
  items present", budget arithmetic, staleness window, and never-auto-evict); unit (storage
  (de)serialization round-trips for the download index); reuse of 032's 6 sync-core tests (now exercised
  against the AsyncStorage-backed store binding). API: one integration test for the new download-index
  endpoint (enrolled-only, signed-links-only, tenant isolation) against local Postgres. *(Detox/Maestro
  device e2e for real filesystem + airplane-mode playback is a documented follow-up.)*
- **Target Platform:** RN mobile (`apps/mobile`) primarily; `apps/api` (`modules/lessons` or a thin
  `modules/offline` read endpoint) for the download-index composition only.
- **Project Type:** SpecKit "Mobile + API" structure within the 4-app monorepo (apps/api, web, admin,
  mobile) — extends 032's `apps/mobile`; adds exactly one read-only API route.
- **Performance Goals:** the download-index issuance is one composition pass over a lesson's content
  blocks → a signed link per asset (p95 < 400ms, bounded by 013's per-asset signing); on-device
  mark-complete and "available offline" detection are local and instant; offline playback issues **zero**
  network requests (SC-001); a captured completion batch reconciles in one sync pass on reconnect (the
  O(unique completions) 032 loop). SC-002 download-and-play targets from the source prompt apply to the
  now-built download capability.
- **Constraints:** every downloadable asset is fetched **only** under 013's short-lived,
  access-controlled signed delivery link — never an unprotected path (FR-001/002); the index endpoint
  enforces **enrolled-only** access (via 015's `EnrollmentsService`) and **published-lesson-only**
  (012's `PublishedLessonLookup`) before issuing any link; a partial/failed download is **never** shown
  available offline (FR-003); offline completion replay is **server-authoritative and idempotent**
  (Art. II/VII/X) — the device invents no completion authority, the `${courseId}:${lessonId}` key doubles
  as the `Idempotency-Key`, and a 409 already-completed counts as a successful sync (FR-008/010); tenant +
  own-learner isolation flows through the authenticated identity and the per-learner download directory
  (Art. IV/V, FR-012); on-device content + queue are protected at rest and **cleared on sign-out after a
  best-effort flush** (Art. V/VI, FR-013); the **2 GB per-learner budget is never auto-evicted** — removal
  is always learner-driven (FR-006); a download is playable offline only within a **configurable 30-day
  validation window** before it must be revalidated under a fresh link (FR-014); UI on `@repo/ui-native` +
  `@repo/design-tokens`, light/dark, accessible (Art. XVI/XIX); `/v1`.
- **Scale/Scope:** a learner enrolled in tens of courses; realistic on-device set up to the 2 GB budget
  (tens of lessons, each with a handful of media items); offline completion queues up to ~50 captures
  between syncs (carried from 032).

## Constitution Check

- [x] Gate 1 (pre-research): no violations. This slice is **additive over 013/016/032**; it introduces no
  new server-side learning rule and no new completion authority — delivery authority stays in 013
  (signed links), completion authority stays in 016 (idempotent ingestion). The one new API route is a
  read-only composition that re-enforces 015's enrolled-only + 012's published-only checks before issuing
  013 links; every read carries `tenant_id` via the principal (Art. IV). On-device stores are derived,
  reconcilable caches (Art. VIII). The download-manager core is pure (no ambient clock / no fetch / no fs
  in the logic), satisfying use-case purity (Art. III) the same way 032's `sync.ts` does.
- [x] Gate 2 (post-design): re-checked. `Idempotency-Key` applied on the replay POST (reused from 032);
  signed-links-only download path (Art. V — never logs the URL); never-auto-evict (FR-006) and
  sign-out-clear (FR-013) honored; tenant + own-learner isolation on the index endpoint and the
  per-learner download directory. Deviations (no new server persistence; staleness/budget enforced
  client-side; secure-store binding behind a port; device e2e descoped) recorded in Complexity Tracking —
  all scope/placement choices, not constitution violations.

Key article notes:
- **Art. II (domain invariants):** "available offline only when every item is present" and "at-most-one
  completion per lesson" are asserted in the pure core's unit tests; the server invariant
  (unique completion) is unchanged and still owned by 016 — the device does not re-implement it.
- **Art. III (use-case purity):** the download-manager core (`download-manager.ts`) is pure — `now` and
  `freeBytes` are supplied by the caller, and item fetching takes an injected `fetchItem`/`writeItem`, so
  there is no HTTP/filesystem/clock coupling in the logic.
- **Art. V (security):** the index endpoint enforces resource-scoped enrolled-only authz in the
  application layer before issuing any 013 link; signed URLs are never logged; downloaded bytes + the
  completion queue are stored under an OS-protected, app-sandboxed, per-learner path and cleared on
  sign-out.
- **Art. VI (privacy/DPDP):** sign-out best-effort flushes unsynced completions, then clears all
  downloaded content + the queue so nothing learner-identifying remains at rest (FR-013); the 30-day
  validation window bounds how long access-controlled content is held offline (FR-014).
- **Art. VIII (cache is derived):** both the download index and the completion queue are reconcilable
  caches hydrated from storage on mount; the server is authoritative for both content (013) and
  completion (016).
- **Art. X (API semantics):** the index route is a `GET` (idempotent, no key needed); the replay POST
  carries `Idempotency-Key` and treats 409 as success.
- **Art. XVI/XIX (frontend/a11y):** screens consume `@repo/ui-native` + `@repo/design-tokens` (light/dark);
  download progress, "available offline", failed/retry, stale, and storage-full states render explicitly.

## Design notes

- **data-model.md:** no new server learning entities — reuse 012's published lessons + content blocks,
  013's `MediaAsset` delivery links, and 016's `LessonCompletion`. On-device models: `DownloadIndex`
  (`{ lessonId, courseId, items: DownloadItem[], state, bytes, availableAt, validatedAt }`),
  `DownloadItem` (`{ itemId, assetId, kind, url, expiresAt, state, bytes, localPath }`), and the carried
  `PendingCompletion { courseId, lessonId, capturedAt }`. Value objects: `DownloadState`
  (not_started | downloading | available | failed | stale), `StorageBudget` (default 2 GB), `OfflineWindow`
  (default 30 days). No Prisma change, no migration.
- **contracts/:** **one new read-only route** — `GET /v1/courses/:courseId/lessons/:lessonId/offline-index`
  returns the download index (one signed 013 link per downloadable content block), enrolled-only +
  published-only (403/404). Reuse `GET /v1/media/:id/download` (013) implicitly via the composition and
  `POST /v1/courses/:courseId/lessons/:lessonId/complete` (016) for replay. Typed errors: 403 not-enrolled,
  404 lesson/asset not deliverable. OpenAPI 3.1; `@repo/api-client` regenerated for the new GET.
- **application:** client use cases (pure) — `planIndex` (build the item list + budget check),
  `nextItem`/`markItemDone`/`markItemFailed` (drive a download), `lessonAvailable` (all items present),
  `budgetRemaining`/`evictable` (storage view; never auto-evicts), `markStale`/`needsRevalidation` (30-day
  window). Surfaced through a `DownloadProvider` React context: `download`, `remove`, `retry`, `storage`,
  `revalidate`. On API: a thin `OfflineIndexService.buildIndex(tenantId, learnerId, courseId, lessonId)`
  reusing `EnrollmentsService` + `PublishedLessonLookup` + 013's signing — no HTTP/SQL in the service.
- **infrastructure:** client adapters — `FileSystemPort` (RNFS binding; `writeItem`/`readItem`/
  `removeLesson`/`freeBytes`), `AsyncStorageStore` (the production `KeyValueStore` binding that finally
  replaces `createMemoryStore`), `EncryptedStore` (keychain-backed at-rest protection), and a
  `makeItemFetcher` HTTP adapter that GETs the signed URL to a local path. On API: `PrismaOfflineIndexReader`
  composing 012's content blocks (`assetKey`) with 013's `MediaService.getDownload`.
- **presentation:** thin native-stack screens/sections — a per-lesson **Download** control on the Course
  screen (progress → "Available offline" → retry/failed), an **Offline / Downloads** screen (per-download
  size + total used + remove + storage-full + stale-revalidate). API side: a thin controller method under
  `JwtAuthGuard`; principal supplies tenant + learner; path params only.
- **frontend:** `apps/mobile` over `@repo/ui-native` + `@repo/design-tokens`; React Navigation v7;
  TanStack Query owns the index read; the download index + completion queue are the only client-persisted
  state and are reconciliation-driven. Downloaded lessons play from `localPath` with zero network.
- **observability:** the download manager reports per-lesson `synced`/`failed`/`bytes`; the API index
  route inherits correlation-ID logging and records 013's existing download-link-issue audit entry
  (no URLs/PII logged). *(Device-side spans are a documented follow-up.)*
- **quickstart.md:** download a lesson → confirm "available offline" only when all items finish → go
  offline and play + mark complete → force-quit and reopen (queue + downloads survive) → reconnect and
  sync (no duplicate) → view storage + remove → exhaust budget (told to free space) → age past 30 days
  (stale → revalidate) → sign out (flush + clear). Run the unit + API integration tests.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| No new server-side persistence or domain module; the only API change is one read-only index route composing 012 + 013. | The spec is explicit (FR-011, Assumptions): this slice adds **no new server learning rule or completion authority**; delivery authority is 013, completion authority is 016. | A server-side "offline package" aggregate would duplicate 013's delivery and 016's completion authority and create a second source of truth (Art. II/VIII violation). |
| Storage budget (2 GB), staleness window (30 days), and never-auto-evict are enforced **client-side** on the device. | These govern *device* storage and *device-held* content lifetime — there is no server state to enforce them against; the server cannot see device free space. | A server quota would be meaningless (it cannot observe device storage) and would add state with no authority over the device. |
| Secure at-rest storage + AsyncStorage + filesystem are bound behind **ports** with the in-memory default retained for tests. | Native modules (keychain/RNFS/AsyncStorage) cannot run in the Vitest core; ports keep the pure logic testable and swap real adapters on device (mirrors 032's `KeyValueStore` seam). | Coupling the core to native modules would make it untestable in CI and violate use-case purity (Art. III). |
| Device e2e (real airplane-mode playback, real filesystem eviction, keychain clear-on-sign-out) is descoped to a documented follow-up; CI covers the pure core + the API route. | Detox/Maestro device runs need a provisioned simulator/device not available in the autonomous build; the high-value, testable safety properties (available-only-when-complete, budget math, never-auto-evict, no-loss sync, tenant isolation) are delivered and gated. | Shipping unverifiable native e2e would violate Art. XX (test-per-code-task); the descoped items are tracked as follow-ups. |
| Conflict policy unchanged (server-authoritative, first-capture-wins on device — carried from 032). | The server (016) is the single source of truth and dedupes idempotently, so a device-side policy cannot corrupt the record. | A bespoke client conflict policy would duplicate server authority (Art. III violation). |
