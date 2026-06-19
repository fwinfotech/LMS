# Quickstart: Mobile Offline Content Download

**Feature ID:** `050-mobile-offline-download`

Demonstrates the slice end-to-end: download a lesson for offline use, play + complete it fully offline,
survive a force-quit, sync back exactly once, manage storage, hit the budget, age into staleness, and
clear everything on sign-out. The new server surface is one read-only route; the rest is on-device.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory), with 012 (a
  published course + lessons whose content blocks carry `assetKey`s), 013 (the referenced media assets in
  the `available` state), 015 (the learner enrolled), and 016 (the idempotent completion endpoint) in
  place.
- The mobile app (`apps/mobile`) buildable; for the pure-core and storage tests no device is needed.

## Run the tests for this slice
```bash
# from the repo root — mobile pure core (download manager + storage + reused sync core)
pnpm --filter @repo/mobile test -- offline
# the new API download-index route (integration, against TEST_DATABASE_URL)
pnpm --filter @repo/api test -- offline-index
# or run the whole gate
pnpm gate
```
The mobile unit suites (`apps/mobile/src/offline/download-manager.test.ts`,
`apps/mobile/src/offline/store.test.ts`, and the carried `sync.test.ts`) run with the in-memory
`KeyValueStore` and a fake `FileSystemPort`. The API integration suite
(`apps/api/src/modules/.../offline-index.integration.test.ts`) is skipped when no test DB is configured.

## Demo over HTTP (the one new route)
Authenticate as the enrolled learner (`/v1/auth/login`) and set `Authorization` / `X-Org-Id` as usual.

1. Fetch the download index — one fresh signed 013 link per downloadable item:
   ```
   GET /v1/courses/{courseId}/lessons/{lessonId}/offline-index
   → 200 { "lessonId": "...", "courseId": "...", "items": [ { "assetId": "...", "url": "https://cdn/...", "expiresAt": "...", "sizeBytes": 48211234 } ] }
   ```
2. The device GETs each item's `url` directly from the CDN (bytes never traverse the API) and writes it to
   `downloads/<learnerId>/<lessonId>/<itemId>`. The lesson flips to **available offline** only once **every**
   item finishes.

## Demo on device (the headline value)
1. **Download:** on the Course screen, tap **Download** for a lesson → progress shows → it reaches
   "Available offline" only when all items complete. Interrupt mid-download → it shows **failed/retry**,
   never "available offline" (FR-003, SC-002).
2. **Play offline:** enable airplane mode → open the lesson → it plays from `localPath` and you can
   **Mark complete** with **zero** network requests (FR-004, SC-001). The completion is captured to the
   persisted queue and shows "Completed (queued)".
3. **Survive restart:** force-quit and reopen the app → the download is still "available offline" and the
   queued completion is still **pending** (FR-007, SC-003) — because the queue is now bound to AsyncStorage,
   not the in-memory store.
4. **Sync once:** disable airplane mode → sync runs → the queued completion replays into
   `POST /v1/courses/{courseId}/lessons/{lessonId}/complete` with `Idempotency-Key: ${courseId}:${lessonId}`
   → it drains. Run sync again → **no-op**, no duplicate (FR-008/010, SC-004).
5. **Storage:** open the **Offline / Downloads** screen → see per-download size + total used vs the 2 GB
   budget → tap **Remove** on a download → its bytes are reclaimed and the total drops (FR-005, SC-006).
6. **Stale → revalidate:** advance the device clock past 30 days (or let the 15-min 013 link expire) →
   the download is marked **stale** → on next connectivity, tap **Revalidate** → the app re-requests
   `offline-index` (fresh links) and re-fetches before the lesson is playable again (FR-014).
7. **Sign out:** tap sign-out → the app **best-effort flushes** unsynced completions, then **clears** all
   downloaded content + the download index + the completion queue → re-launch shows nothing at rest
   (FR-013, Q2).

## Negative paths
- **Storage full:** with downloads near the 2 GB budget, start another download → you are told to free
  space and **no partial item** is presented as available offline; the app **never auto-deletes** an
  existing download to make room (FR-006, SC-007, Q1).
- **Flaky sync:** with several queued completions where one send fails → the other completions still sync
  and the failed one is retained for the next attempt (FR-009, SC-005).
- **Not enrolled:** request `offline-index` for a course you are not enrolled in → `403`
  (`OfflineIndexForbiddenError`).
- **Not downloadable:** request `offline-index` for an unpublished/foreign lesson, or one with no
  deliverable assets → `404` (`LessonNotDownloadableError`).
- **Access revoked:** after enrollment is revoked, syncing a previously-downloaded lesson's completion →
  refused by 016 (the device adds no authority); it is not recorded (FR-011, SC-008).

## Tenant-isolation check
- Sign in as a different learner / different organization → the `offline-index` route returns only that
  learner's tenant's data, and the per-learner sandbox directory means no learner ever sees another's
  downloads or progress on the device (FR-012, SC-009).
