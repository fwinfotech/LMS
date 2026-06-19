# Contracts: Mobile Offline Content Download — routes & internal ports

**Feature ID:** `050-mobile-offline-download`

This slice adds **exactly one new, read-only HTTP route** (the download index) and otherwise **reuses**
two existing routes (013's signed delivery + 016's idempotent completion). Everything else is on-device
infrastructure (ports/config), documented below. The mobile client adds **no new completion authority**.

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization and learner from the authenticated principal.

---

## New route — download index

```
GET /v1/courses/{courseId}/lessons/{lessonId}/offline-index
```

Returns the **download index** for a published lesson the authenticated learner is enrolled in: the set of
content/media items that make the lesson playable offline, each with a **fresh short-lived 013 signed
delivery link**. The device fetches each item under its link and writes it to the sandbox. Re-requesting
this route is how the device **revalidates** a stale download (D5) — it always issues fresh links.

- **Auth:** authenticated learner; enrolled-only (via 015's `EnrollmentsService`), published-lesson-only
  (via 012's `PublishedLessonLookup`). Resource-scoped in the application layer (Art. V).
- **Idempotent:** yes — it is a `GET`; **no `Idempotency-Key`** required.
- **Request body:** none (path params only).
- **Success:** `200 OK` with the download index:

```json
{
  "lessonId": "<lessonId>",
  "courseId": "<courseId>",
  "items": [
    {
      "itemId": "block-2",
      "assetId": "<mediaAssetId>",
      "kind": "video",
      "url": "https://cdn.example/...signed...",
      "expiresAt": "2026-06-20T10:15:00.000Z",
      "sizeBytes": 48211234
    }
  ]
}
```

- **Errors:**
  - `403 Forbidden` — the learner is not enrolled in the course (`OfflineIndexForbiddenError`,
    a `ForbiddenError`).
  - `404 Not Found` — the lesson is not a published, non-deleted lesson of the course, or none of its
    referenced assets are deliverable (`LessonNotDownloadableError`, a `NotFoundError`).
  - `409 Conflict` — a referenced asset exists but is not currently deliverable (pending/scanning/
    quarantined/deleted) — surfaced per item from 013's `MediaNotDeliverableError`; the index returns only
    the deliverable items and omits the rest. *(If the lesson has no deliverable items, this collapses to
    the 404 above. (inferred))*
  - `401 Unauthorized` — missing/invalid token.

> Records 013's existing **download-link-issue audit** entry per issued link (Art. II/IX). The signed URL
> itself is **never logged** (Art. V).

---

## Reused route — signed delivery (feature 013)

```
GET /v1/media/{id}/download
```

The `offline-index` route composes this internally to mint each item's link; the device may also call it
directly to refresh a single expired item. Returns `{ url, expiresAt }`, TTL 15 min
(`DOWNLOAD_TTL_S = 900`); `409` (`MediaNotDeliverableError`) when the asset is not `available`.
Unchanged by this slice.

## Reused route — idempotent completion replay (feature 016)

```
POST /v1/courses/{courseId}/lessons/{lessonId}/complete
```

The persisted offline completion queue replays into this route on reconnect — exactly as 032 does today.

- **Idempotency:** the device sends `Idempotency-Key: ${courseId}:${lessonId}` (the completion key).
- **Client interpretation (`apps/mobile/src/lib/api.ts`, `makeCompletionSender`):** `2xx` → recorded →
  drop from queue; `409` already-completed → idempotent success → drop from queue; any other status /
  network error / throw → **retain** for the next sync (no-loss).
- **Server enforcement (unchanged, 016):** enrolled-only (`403 ProgressForbiddenError`),
  published-lesson-only (`404 LessonNotCompletableError`), at-most-one completion per learner-and-lesson.
  A completion for content the learner no longer has access to is refused here (FR-011, SC-008) — the
  device adds no authority of its own.

Unchanged by this slice; `@repo/api-client` does **not** need regeneration for these two reused routes.

---

## Internal (non-HTTP) contracts — server

- **`OfflineIndexService.buildIndex(tenantId, learnerId, courseId, lessonId): DownloadIndexView`** — the
  pure application use case behind the new route. Checks enrolled (`EnrollmentsService`) + published
  (`PublishedLessonLookup`), enumerates the lesson's `assetKey`-bearing content blocks (012), and issues a
  013 signed link per deliverable asset (`MediaService.getDownload`). No HTTP/SQL/storage SDK in the
  service (Art. III).
- **`PrismaOfflineIndexReader`** — infra adapter reading 012 content blocks + resolving 013 assets; reuses
  013's `MediaService` for signing and audit. Tenant-filtered on every read (Art. IV).

## Internal (non-HTTP) contracts — device

- **`KeyValueStore` (032 port) → `AsyncStorageStore`** — the production binding finally replaces
  `createMemoryStore`; persists `lumen.offline.completions` (queue) and `lumen.offline.downloads` (index).
- **`FileSystemPort`** — `writeItem(localPath, url) / readItem(localPath) / removeLesson(lessonId) /
  freeBytes()`; bound to RNFS on device, in-memory in tests.
- **`EncryptedStore`** — keychain-backed at-rest protection for the queue/index keys (Art. V/VI).
- **`makeItemFetcher(getToken)`** — HTTP adapter that GETs a signed item URL to a local path; resolves the
  written byte count.
- **Pure download-manager core** (`download-manager.ts`): `planIndex`, `nextItem`, `markItemDone`,
  `markItemFailed`, `lessonAvailable`, `budgetRemaining`, `evictable`, `markStale`, `needsRevalidation` —
  no fetch/fs/clock coupling (Art. III), unit-tested.

## Config

| Key | Default | Meaning |
|---|---|---|
| `STORAGE_BUDGET_BYTES` | `2_000_000_000` (2 GB) | per-learner on-device download budget (FR-006/Q4) |
| `OFFLINE_WINDOW_DAYS` | `30` | playable-offline window before revalidation (FR-014/Q3) |
| 013 `DOWNLOAD_TTL_S` | `900` | signed-link TTL (reused; an expired link forces a fresh index) |

## Deferred (not in this release)

- A device-token registration route for push (021) — the other 032-predicted addition; not needed here.
- A server-side persisted offline package/manifest — rejected (D1): 013 stays the single delivery
  authority.
- Per-tenant fair-use throttling on `offline-index` issuance (Art. IV) if polling abuse appears.
- Per-item resumable/background download and a richer per-item rejection reason surfaced to the learner.
