# Research: Mobile Offline Content Download

**Feature ID:** `050-mobile-offline-download`

Brief record of the key decisions made building the slice, and the alternatives weighed. Several entries
note where the implementation deliberately keeps authority on the server (013/016) and confines the new
work to the device, plus the one small read-only API route that closes 032's descoped download gap.

## Decisions

### D1 — One read-only download-index route over 013 links; no offline-package aggregate
The device needs to know *which* assets make a lesson playable offline and *how* to fetch each under an
access-controlled link. **Chosen:** add `GET /v1/courses/:courseId/lessons/:lessonId/offline-index` that
composes 012's lesson content blocks (each block's optional `assetKey`) with 013's
`GET /v1/media/:id/download` to return one short-lived signed link per downloadable item, after
re-enforcing 015's enrolled-only and 012's published-only checks. **Alternative:** a server-side
"OfflinePackage" aggregate that bundles and persists a downloadable manifest. **Why:** the spec is
explicit (FR-001/002/011, Assumptions) that the *only* sanctioned fetch path is a fresh 013 link and that
this slice adds **no new completion/delivery authority**; composing on read keeps 013 the single delivery
authority with no second source of truth (Art. II/VIII). 032's contracts README already predicted exactly
this "download manifest read enumerating a lesson's downloadable media over 013 signed URLs". (inferred)

### D2 — Available-offline is all-or-nothing, enforced by the pure download-manager core
**Chosen:** a `DownloadIndex` is `available` only when **every** `DownloadItem` reaches `available`; a
lesson in `downloading`/`failed` is never surfaced as playable offline (FR-003, SC-002). The pure core's
`lessonAvailable(index)` returns true only when all items are present, and `markItemFailed` flips the
lesson to `failed`. **Alternative:** mark the lesson available optimistically and degrade on first missing
item at playback. **Why:** the invariant must hold *before* playback (the learner may be fully offline when
they open it), so it is computed at download time, not playback time; this is the device analogue of 013's
"no delivery before available". This is unit-tested directly (no native deps).

### D3 — Bind 032's `KeyValueStore` to real AsyncStorage; persist the completion queue for real
032 shipped the persistence **port** (`KeyValueStore`) with only `createMemoryStore` ("Replace with
AsyncStorage on device" — so the queue does not actually survive a restart yet). **Chosen:** add an
`AsyncStorageStore` binding and wire it as the production default in `OfflineProvider`, leaving the
in-memory store for tests. **Alternative:** a new bespoke persistence layer. **Why:** the seam already
exists and is tested; binding it closes FR-007/SC-003 (completions survive a force-quit) with zero change
to the proven pure `sync.ts` core. The completion key `${courseId}:${lessonId}` continues to double as the
`Idempotency-Key`, so replay stays idempotent (016, FR-008/010).

### D4 — Storage budget, staleness, and eviction are device-side and learner-driven
**Chosen:** enforce the **2 GB per-learner budget**, the **30-day validation window**, and
**never-auto-evict** entirely on the device — `budgetRemaining(freeBytes, index)` gates new downloads,
`needsRevalidation(now, validatedAt)` marks a download `stale` past the window, and removal is only ever
triggered by an explicit learner action (`remove(lessonId)`); the manager **never** deletes a learner's
download to make room. **Alternative:** a server-tracked quota / LRU auto-eviction. **Why:** the policy
governs *device* storage and *device-held* content, which the server cannot observe; auto-eviction is
explicitly forbidden by the clarified spec (Q1 / FR-006 — "never auto-delete a learner's downloads; only
prompt"). Budget/window are configurable constants (`STORAGE_BUDGET_BYTES`, `OFFLINE_WINDOW_DAYS`).

### D5 — Stale revalidation re-fetches under a fresh link; expired links are never reused
**Chosen:** past the 30-day window (or when 013's link has expired, default 15-min TTL) the download is
marked `stale` and, on the next connectivity, the manager re-requests the `offline-index` (fresh signed
links) and re-fetches the items before the lesson is playable again (FR-002/014). **Alternative:** cache
the signed URL and keep replaying it / extend its lifetime. **Why:** 013 issues short-lived links by
design and an expired link must require a fresh one (FR-002); reusing an expired link is impossible and
holding content indefinitely violates the access-control bound (FR-014, Q3). The on-device `expiresAt`
mirrors 013's `expiresAt` so the manager knows when a link is dead.

### D6 — Sign-out: best-effort flush, then clear all downloads + the queue
**Chosen:** on sign-out, run one best-effort `sync()` of the completion queue (drop what the server
accepts), then unconditionally clear the per-learner download directory, the download index, and the
completion queue from the device. **Alternative:** retain unsynced completions across sign-out / keep
downloads for a later sign-in. **Why:** the clarified spec (Q2 / FR-013) requires that nothing
learner-identifying remain at rest after sign-out (fail-closed for DPDP on a shared/handed-off device);
a best-effort flush preserves work where connectivity allows without blocking sign-out on the network.

### D7 — Filesystem + secure store behind ports; pure manager core (mirrors 032)
**Chosen:** the download manager logic is pure (`now`, `freeBytes`, item bytes supplied by the caller;
`fetchItem`/`writeItem`/`removeLesson` injected via a `FileSystemPort`), and at-rest protection is a
`KeyValueStore`/`EncryptedStore` port. **Alternative:** call RNFS/keychain directly inside the manager.
**Why:** native modules can't run in Vitest; ports keep the safety invariants (D2, D4) unit-testable in CI
and the native adapters swappable on device — the same seam strategy 032 used for `KeyValueStore`
(Art. III).

### D8 — No new server domain event; reuse 016's `LessonCompleted` on replay
**Chosen:** offline completions replay into 016's existing `complete` endpoint, which already emits
`LessonCompleted` via the 003 outbox on first record. **Alternative:** a new "OfflineDownloaded" /
"OfflineSynced" event. **Why:** no consumer needs a download/sync event, and 016 already owns the only
state change (completion); emitting an unconsumed event adds outbox surface for no benefit (Art. XIV).
(inferred)

## Open follow-ups (carried, not blocking)
- Device e2e (Detox/Maestro): real airplane-mode playback, real filesystem eviction, keychain
  clear-on-sign-out (D2, D6, D7).
- Background/queued multi-item download with resume of a partially-fetched item (current core retries the
  whole item) and concurrency limits (D2).
- A device-token registration route for push (021) — the other 032-predicted addition; not needed here.
- Per-tenant fair-use limits on `offline-index` issuance if the route sees abusive polling (Art. IV).
- Surfacing a per-item sync-rejection reason to the learner (carried 032 follow-up).
