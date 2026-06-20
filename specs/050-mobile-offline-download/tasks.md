# Tasks: Mobile Offline Content Download

**Feature ID:** `050-mobile-offline-download` · plan: `specs/050-mobile-offline-download/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This slice is **apps/mobile heavy**: the
> only server change is one read-only download-index route on `apps/api`; everything else is on-device.

## Phase 1 — Setup
- [x] T001 [setup] Create `apps/api/src/modules/offline` with domain/application/infrastructure/
  presentation folders and `offline.tokens.ts` (`OFFLINE_INDEX_READER`); no new Prisma model — this
  module composes 012 content blocks + 013 signing + 015 enrollment only. [MOBILE-OFFLINE]
- [x] T002 [setup] Scaffold the device offline core under `apps/mobile/src/lib/offline/` (download-manager
  core, ports, storage keys `lumen.offline.downloads` / `lumen.offline.completions`) and the
  `DownloadProvider` context folder under `apps/mobile/src/providers/`; register config defaults
  `STORAGE_BUDGET_BYTES = 2_000_000_000` and `OFFLINE_WINDOW_DAYS = 30` in
  `apps/mobile/src/lib/offline/config.ts`. [MOBILE-OFFLINE]

## Phase 2 — Schema & data model
- [x] T010 [schema] No server migration. Define the on-device types in
  `apps/mobile/src/lib/offline/types.ts`: `DownloadedLesson` (`lessonId, courseId, state, items, bytes,
  availableAt, validatedAt`), `DownloadItem` (`itemId, assetId, kind, url, expiresAt, state, bytes,
  localPath`), value objects `DownloadState` (`not_started|downloading|available|failed|stale`) and
  `ItemState` (`pending|downloading|available|failed`); reuse 032's `PendingCompletion` shape unchanged.
  [MOBILE-OFFLINE]
- [x] T011 [test] Type/serialization round-trip test for the download index (`DownloadedLesson[]`
  serialize → parse → deep-equal, including `null` `availableAt`/`localPath`) —
  `apps/mobile/src/lib/offline/storage.test.ts`. [MOBILE-OFFLINE]

## Phase 3 — Domain (pure)
- [x] T020 [domain] Pure download-manager core in `apps/mobile/src/lib/offline/download-manager.ts`:
  `planIndex(indexView, now, budgetState)` (build `DownloadItem[]` + budget check), `nextItem(lesson)`,
  `markItemDone(lesson, itemId, bytes, localPath, now)`, `markItemFailed(lesson, itemId)`,
  `lessonAvailable(lesson)` (true only when every item `available`), `budgetRemaining(lessons, budget)`,
  `evictable(lessons)` (never auto-evicts — returns learner-removable list only), `markStale(lesson)`,
  `needsRevalidation(lesson, now, windowDays)` (`now - validatedAt > window` or link expired) — no
  fetch/fs/clock coupling (`now`/`freeBytes` injected, Art. III). [MOBILE-OFFLINE]
- [x] T021 [test] Domain unit tests in `apps/mobile/src/lib/offline/download-manager.test.ts`:
  `lessonAvailable` false on any partial/failed item and true only when all present; `budgetRemaining`
  arithmetic and storage-full detection; `needsRevalidation` at/after the 30-day window and on an expired
  link; `evictable` never selects automatically; `markStale` transitions to `stale`. [MOBILE-OFFLINE]
- [x] T022 [domain] Server-side domain in `apps/api/src/modules/offline/domain/`: `DownloadIndexView` read
  model + `DownloadIndexItem` (`itemId, assetId, kind, url, expiresAt, sizeBytes`), `OfflineIndexReader`
  port, typed errors `OfflineIndexForbiddenError` (403, a `ForbiddenError`) and `LessonNotDownloadableError`
  (404, a `NotFoundError`). [MOBILE-OFFLINE]
- [x] T023 [test] Domain unit test for the typed errors' codes/status mapping and `DownloadIndexView`
  shape — `apps/api/src/modules/offline/domain/offline-index.domain.test.ts`. [MOBILE-OFFLINE]

## Phase 4 — Application (use cases)
- [x] T030 [app] `OfflineIndexService.buildIndex(tenantId, learnerId, courseId, lessonId)` in
  `apps/api/src/modules/offline/application/offline-index.service.ts`: enrolled check via 015's
  `EnrollmentsService` (else `OfflineIndexForbiddenError`), published check via 012's
  `PublishedLessonLookup` (else `LessonNotDownloadableError`), enumerate the lesson's `assetKey`-bearing
  content blocks, issue a 013 signed link per deliverable asset; omit non-deliverable items; collapse to
  404 when none deliverable. No HTTP/SQL/storage SDK in the service (Art. III). [MOBILE-OFFLINE]
- [x] T031 [test] Use-case unit test in
  `apps/api/src/modules/offline/application/offline-index.service.test.ts` (faked reader/enrollments/
  publish ports): refuses non-enrolled (403), refuses unpublished/foreign lesson (404), omits
  non-deliverable items, 404 when zero deliverable, returns one item per deliverable asset. [MOBILE-OFFLINE]
- [x] T032 [app] Device-side `DownloadProvider` use cases in
  `apps/mobile/src/providers/DownloadProvider.tsx`: `download(courseId, lessonId)` (fetch index → drive
  items via `nextItem`/`markItemDone`/`markItemFailed` → persist), `remove(lessonId)`, `retry(lessonId)`,
  `storage()` (derive `StorageUsage`), `revalidate(lessonId)` (re-request index under fresh links);
  hydrates the download index + completion queue from storage on mount; reuses 032's replay on reconnect.
  [MOBILE-OFFLINE]
- [x] T033 [test] `apps/mobile/src/providers/DownloadProvider.test.tsx` (in-memory store + fake
  `FileSystemPort`/`fetchItem`): a lesson reaches `available` only when all items finish; a failed item
  keeps the lesson out of `available` and is retryable; `remove` reclaims bytes and clears the entry;
  `revalidate` refreshes a stale lesson; storage-full halts and surfaces the prompt. [MOBILE-OFFLINE]

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaOfflineIndexReader` in
  `apps/api/src/modules/offline/infrastructure/prisma-offline-index.reader.ts`: reads 012 published
  lesson + `assetKey`-bearing content blocks (tenant-filtered, Art. IV), resolves 013 assets and reuses
  013's `MediaService.getDownload` to sign each deliverable asset (records 013's existing
  download-link-issue audit; never logs the URL). [MOBILE-OFFLINE]
- [x] T041 [test] Integration test against local Postgres in
  `apps/api/src/modules/offline/infrastructure/offline-index.integration.test.ts`: returns one fresh
  signed link per deliverable asset, omits non-deliverable assets, tenant isolation (a foreign-tenant
  reader sees nothing), and a learner's own tenant only. [MOBILE-OFFLINE]
- [x] T042 [infra] `AsyncStorageStore` in `apps/mobile/src/lib/offline/async-storage-store.ts` — the
  production `KeyValueStore` binding that finally replaces 032's `createMemoryStore`, persisting
  `lumen.offline.completions` and `lumen.offline.downloads`. [MOBILE-OFFLINE]
- [x] T043 [test] `apps/mobile/src/lib/offline/async-storage-store.test.ts` (mocked AsyncStorage):
  set/get/remove round-trip and that a re-hydrated queue + index survive a simulated restart. [MOBILE-OFFLINE]
- [x] T044 [infra] `FileSystemPort` RNFS binding in `apps/mobile/src/lib/offline/file-system.ts`
  (`writeItem(localPath, url)` / `readItem(localPath)` / `removeLesson(lessonId)` / `freeBytes()`) under a
  per-learner directory `downloads/<learnerId>/<lessonId>/<itemId>`; in-memory fake retained for tests.
  [MOBILE-OFFLINE]
- [x] T045 [test] `apps/mobile/src/lib/offline/file-system.test.ts` (in-memory fake): write/read/remove
  reclaims bytes; `removeLesson` deletes only that lesson's per-learner directory; `freeBytes` reflects
  removals. [MOBILE-OFFLINE]
- [x] T046 [infra] `EncryptedStore` keychain binding in `apps/mobile/src/lib/offline/encrypted-store.ts`
  (Art. V/VI at-rest protection for the queue/index keys) and a `clearAll()` used on sign-out; in-memory
  fake retained for tests. [MOBILE-OFFLINE]
- [x] T047 [test] `apps/mobile/src/lib/offline/encrypted-store.test.ts`: protected get/set round-trip and
  `clearAll()` leaves no key readable (sign-out clears everything at rest). [MOBILE-OFFLINE]
- [x] T048 [infra] `makeItemFetcher(getToken)` HTTP adapter in `apps/mobile/src/lib/offline/fetcher.ts`
  that GETs a signed item URL to a local path and resolves the written byte count (never logs the URL).
  [MOBILE-OFFLINE]
- [x] T049 [test] `apps/mobile/src/lib/offline/fetcher.test.ts` (mocked fetch + fake FS): writes bytes to
  the local path, returns the written size, and surfaces a failure as a retainable item failure. [MOBILE-OFFLINE]

## Phase 6 — Presentation
- [x] T050 [api] `OfflineIndexController` in
  `apps/api/src/modules/offline/presentation/offline-index.controller.ts` under `JwtAuthGuard`:
  `GET /v1/courses/:courseId/lessons/:lessonId/offline-index` (200 returns the download index; 403
  not-enrolled; 404 not-downloadable); principal supplies tenant + learner; path params only; OpenAPI tag
  `offline`; `@repo/api-client` regenerated for the new GET. [MOBILE-OFFLINE]
- [x] T051 [test] Contract/integration test in
  `apps/api/src/modules/offline/presentation/offline-index.controller.integration.test.ts`: 200 with
  signed items for an enrolled learner on a published lesson, 403 non-enrolled, 404 unpublished/no
  deliverable assets, 401 missing token. [MOBILE-OFFLINE]

## Phase 8 — Frontend (apps/mobile)
- [x] T060 [ui] Per-lesson **Download** control on the Course screen
  (`apps/mobile/src/screens/CourseScreen.tsx` + `apps/mobile/src/components/DownloadControl.tsx`) over
  `@repo/ui-native` + `@repo/design-tokens` (light/dark, a11y): renders not-started → progress →
  "Available offline" → failed/retry → stale/revalidate; never shows a partial/failed lesson as available.
  [MOBILE-OFFLINE]
- [x] T061 [test] `apps/mobile/src/components/DownloadControl.test.tsx` (RNTL): renders each state from
  provider state; "Available offline" appears only when `lessonAvailable` is true; retry re-enqueues a
  failed download. [MOBILE-OFFLINE]
- [x] T062 [ui] **Offline / Downloads** screen `apps/mobile/src/screens/OfflineDownloadsScreen.tsx`:
  per-download size + total used + remaining budget, learner-driven remove, storage-full prompt, and
  stale → revalidate action — wired to `DownloadProvider.storage()`/`remove()`/`revalidate()`. [MOBILE-OFFLINE]
- [x] T063 [test] `apps/mobile/src/screens/OfflineDownloadsScreen.test.tsx` (RNTL): shows per-lesson +
  total bytes, remove reclaims and updates totals, storage-full message renders, and stale lesson exposes
  a revalidate action. [MOBILE-OFFLINE]
- [x] T064 [ui] Offline playback path: a lesson in `available` plays from `localPath` and is completable
  with zero network in `apps/mobile/src/screens/LessonPlayerScreen.tsx`, enqueuing the offline completion
  into the persisted queue (032's `enqueue` against the AsyncStorage-backed store). [MOBILE-OFFLINE]
- [x] T065 [test] `apps/mobile/src/screens/LessonPlayerScreen.test.tsx`: offline playback issues no network
  request and a captured completion is enqueued once (deduped by `${courseId}:${lessonId}`). [MOBILE-OFFLINE]

## Phase 7 — Wire & cross-module
- [x] T070 [wire] `OfflineModule` in `apps/api/src/modules/offline/offline.module.ts` imports
  `AuthModule` + `EnrollmentsModule` (015) + `LessonsModule` (012) + `MediaModule` (013); provides
  `OfflineIndexService`, binds `OFFLINE_INDEX_READER` → `PrismaOfflineIndexReader`; register in
  `app.module.ts`. [MOBILE-OFFLINE]
- [x] T071 [wire] Device wiring in `apps/mobile/src/App.tsx`: bind the `KeyValueStore` port to
  `AsyncStorageStore` (replacing `createMemoryStore`), bind `FileSystemPort`/`EncryptedStore`/
  `makeItemFetcher` to their real adapters, mount `DownloadProvider` above the navigator, and on sign-out
  best-effort flush 032's queue then `EncryptedStore.clearAll()` + `FileSystemPort.removeLesson` all
  per-learner downloads. [MOBILE-OFFLINE]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 AVAILABLE-ONLY-WHEN-COMPLETE: a `DownloadedLesson` is `available`/playable offline only when
  every `DownloadItem` is `available`; a partial/failed lesson is never surfaced as available
  (`lessonAvailable`, FR-003/SC-002).
- [x] INV-2 OFFLINE-PLAYBACK-ZERO-NETWORK: an `available` lesson plays and is completable purely from
  `localPath` with no link request offline (FR-004/SC-001).
- [x] INV-3 AT-MOST-ONE-COMPLETION: captures dedupe locally by `${courseId}:${lessonId}` and 016 dedupes
  again on replay — re-marking never yields two completions on device or server (FR-010/SC-004).
- [x] INV-4 NO-LOSS-SYNC: a failed send is retained for the next sync and an idempotent 409 counts as a
  successful sync (carried 032 property, FR-008/009/SC-004/005).
- [x] INV-5 NEVER-AUTO-EVICT: the manager never deletes a learner's download to make room; removal is only
  ever learner-driven (`evictable` selects nothing automatically, FR-006/Q1).
- [x] INV-6 BOUNDED-OFFLINE-WINDOW: past `OFFLINE_WINDOW_DAYS` (or an expired link) a download is `stale`
  and must be revalidated under a fresh link before playback (`needsRevalidation`, FR-014/Q3).
- [x] INV-7 SIGN-OUT-LEAVES-NOTHING: after a best-effort flush, all downloaded content + index + queue are
  cleared from the device (`EncryptedStore.clearAll` + per-learner directory removal, FR-013/Q2).
- [x] INV-8 TENANT-AND-OWN-LEARNER-ISOLATION: the `offline-index` endpoint reads only the authenticated
  learner's tenant and a learner never sees another learner's/org's downloads or progress (FR-012/SC-009,
  Art. IV).
