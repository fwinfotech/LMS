# Data Model: Mobile Offline Content Download

**Feature ID:** `050-mobile-offline-download`

This slice adds **no server-side learning entity, no Prisma model, and no migration**. It reuses 012's
published lessons + content blocks (each block's optional `assetKey`), 013's `MediaAsset` and its signed
delivery links, and 016's `LessonCompletion` (the authoritative completion record). All net-new entities
are **on the device** (the mobile app), held in app-sandboxed, per-learner storage and treated as derived,
reconcilable caches (Art. VIII) — never the source of completion or delivery authority.

## Server entities (reused, unchanged)

- **Published lesson + content blocks (012):** the lesson's content blocks carry an optional `assetKey`
  referencing a media asset; the set of `assetKey`-bearing blocks of a published lesson defines its
  downloadable items. Read-only here.
- **MediaAsset (013):** delivered only when `available`; `GET /v1/media/:id/download` issues a short-lived
  signed CDN link (`{ url, expiresAt }`, TTL 15 min). Read-only here.
- **LessonCompletion (016):** the authoritative, idempotent, tenant-scoped completion record
  (`@@unique(tenantId, learnerId, lessonId)`). The device replays into 016's `complete` endpoint;
  no field of this model changes here.

## On-device entities

### DownloadedLesson (a.k.a. DownloadIndex)
A lesson a learner marked for offline use, with an overall state, the bytes it occupies, and validation
timestamps. Composed of one or more `DownloadItem`s. Persisted in the download index JSON under
`lumen.offline.downloads`, scoped to the signed-in learner.

| Field | Type | Notes |
|---|---|---|
| `lessonId` | string (UUID) | the downloaded lesson |
| `courseId` | string (UUID) | the course it belongs to (for the completion key + 016 replay) |
| `state` | `DownloadState` | `not_started \| downloading \| available \| failed \| stale` |
| `items` | `DownloadItem[]` | the download index — the unit of "fully available offline" |
| `bytes` | number | total on-device bytes occupied by this lesson's items |
| `availableAt` | number \| null | epoch ms the lesson first became `available` (null until all items present) |
| `validatedAt` | number | epoch ms of the last successful validation (drives the 30-day window) |

### DownloadItem
A single stored content/media file on the device belonging to a `DownloadedLesson`, with its own fetch
state, on-device size, and the signed link it was (or will be) fetched under.

| Field | Type | Notes |
|---|---|---|
| `itemId` | string | stable id derived from the content block / asset |
| `assetId` | string (UUID) | the 013 `MediaAsset` id |
| `kind` | string | content/media kind (from the 012 content block) |
| `url` | string | the 013 signed delivery link used to fetch (never logged) |
| `expiresAt` | number | epoch ms the signed link expires (mirrors 013's `expiresAt`) |
| `state` | `ItemState` | `pending \| downloading \| available \| failed` |
| `bytes` | number | on-device size of the fetched file |
| `localPath` | string \| null | sandbox path the bytes were written to; played from here offline |

### PendingCompletion (carried from 032, now truly persisted)
The ordered set of lesson completions captured on the device, held under `lumen.offline.completions`,
**bound to real AsyncStorage** so it survives an app restart (FR-007). Unchanged shape.

| Field | Type | Notes |
|---|---|---|
| `courseId` | string (UUID) | |
| `lessonId` | string (UUID) | |
| `capturedAt` | number | epoch ms, supplied by the caller (pure core, no ambient clock) |

Deduped to one per `${courseId}:${lessonId}` (the completion key) by 032's `dedupe`/`enqueue`.

## Value objects

- **DownloadState** — `not_started | downloading | available | failed | stale`. `available` is reachable
  **only** when every `DownloadItem.state === 'available'`; `stale` is set when the offline window lapses
  or a link expires (D5).
- **StorageBudget** — the per-learner on-device download budget, default **2 GB** (`STORAGE_BUDGET_BYTES`,
  configurable). `budgetRemaining = STORAGE_BUDGET_BYTES - sum(lesson.bytes)`.
- **OfflineWindow** — the bounded playable-offline window, default **30 days** (`OFFLINE_WINDOW_DAYS`,
  configurable). A download `needsRevalidation(now)` once `now - validatedAt > window`.

## Read models

- **StorageUsage** — derived on the device: `{ total: number, perLesson: { lessonId, title, bytes }[],
  budget: number, remaining: number }`. Drives the Offline/Downloads screen and the storage-full prompt.
- **SyncOutcome** — carried from 032's `ReplayOutcome` `{ synced: number, remaining: PendingCompletion[] }`:
  how many captured completions were accepted (a 409 already-recorded counts as accepted) and which remain
  to retry.

## Invariants

- **Available-only-when-complete** — a `DownloadedLesson` is `available` (and thus playable offline) only
  when all of its `DownloadItem`s are `available`; a partial/failed lesson is never surfaced as available
  (FR-003, SC-002). Enforced by the pure core (`lessonAvailable`) and unit-tested.
- **Offline playback issues no network** — a lesson in `available` plays and is completable purely from
  `localPath`; no link request is made offline (FR-004, SC-001).
- **At-most-one completion per (course, lesson)** — captures dedupe locally by the completion key and the
  server (016) dedupes again on replay; re-marking a lesson never yields two completions on device or
  server (FR-010, SC-004).
- **No-loss / no-duplication sync** — a failed send is retained for the next sync; an idempotent 409 is a
  successful sync (FR-008/009, SC-004/005) — the proven 032 property, unchanged.
- **Never auto-evict** — the manager never deletes a learner's download to make room; removal is only ever
  learner-driven (FR-006, Q1).
- **Bounded offline window** — past `OFFLINE_WINDOW_DAYS` (or an expired link) the download is `stale` and
  must be revalidated under a fresh link before it can be played again (FR-014, Q3).
- **Sign-out leaves nothing at rest** — after a best-effort flush, all downloaded content + the index +
  the queue are cleared (FR-013, Q2).
- **Tenant + own-learner isolation** — downloads live under a per-learner sandbox directory; the
  `offline-index` endpoint reads only the authenticated learner's tenant; a learner never sees another
  learner's or another org's downloads/progress (FR-012, SC-009).

## Domain events

- **None new.** Offline completions replay into 016's `complete`, which already emits **`LessonCompleted`**
  via the 003 transactional outbox on first record (single owner: 016). No download/sync event is emitted
  — no consumer needs one (Art. XIV). (inferred)

## Prisma model

None. No server schema change and **no migration** in this slice — 012/013/016 own all server tables. The
003 outbox is reused transitively via 016's existing completion path. (No `migrations-extra/append_only.sql`
change either; the only audit write is 013's existing download-link-issue audit, reused by the index route.)

## Indexes

No new database index. Reused server indexes that power this slice:
- 016 `@@unique([tenantId, learnerId, lessonId])` — idempotent completion on replay.
- 013 `@@index([tenantId, ownerId])` + `available`-state filter — signing the per-item delivery link.
- 012 published-lesson + content-block reads — enumerating a lesson's downloadable `assetKey` items.

On-device "indexes": the download index keys by `lessonId`; the completion queue keys by the
`${courseId}:${lessonId}` completion key.

## Migration notes

No migration. The download-index route is a read-only composition over existing 012/013 data; AsyncStorage,
the per-learner download directory, and the keychain at-rest binding are device-local and require no
server schema or `migrations-extra` change.
