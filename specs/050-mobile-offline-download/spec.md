# Feature Specification: Mobile Offline Content Download

**Feature ID:** `050-mobile-offline-download`
**Status:** Draft
**Inputs:** `speckit-prompts/050-mobile-offline-download/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Let a learner on intermittent connectivity download lessons and their media ahead of time, play them
back fully offline, manage how much device storage downloads consume, and never lose their place — by
saving content to the device and keeping the offline completion record on the device too, so it
survives an app restart and syncs back exactly once when the connection returns.

> **Context (why this slice exists):** Feature **032 (mobile experience & offline)** shipped only the
> **offline completion capture-and-sync core** plus the Home / Course / Certificates screens; it
> **explicitly descoped lesson/media download** (this slice now defines that scope: any lesson whose
> content/media assets are downloadable via 013's delivery links is eligible, subject to a
> **configurable per-lesson and per-learner total download budget** — default total **2 GB per learner**
> on the device — beyond which the learner is told to free space before downloading more) and left the
> offline queue bound to a **default in-memory store**
> (`createMemoryStore` — the persistence port exists but "Replace with AsyncStorage on device" is a
> deferred follow-up, so the queue does **not** actually survive a real restart yet). This slice closes
> both gaps: it delivers the headline download-for-offline value on top of **013 (files & media)** —
> which already issues short-lived, access-controlled signed delivery links for available assets — and
> it persists the offline completion store to the device so captured completions truly outlive a
> restart, replaying through the same idempotent completion path that **016 (progress tracking)** and
> **034 (course-completed event)** already own. No new server-side completion authority is introduced.

## Clarifications

### Session 2026-06-20

- Q: When device storage is constrained, should the system automatically evict downloads to make room, or only ever prompt the learner? → A: **Never auto-delete a learner's downloads; only prompt** — the learner explicitly chooses what to remove (learner-owned content is never silently destroyed; eviction is always learner-driven, fail-safe for the learner's work).
- Q: On sign-out, must all downloaded content and the offline completion queue be cleared immediately, or may unsynced completions be retained? → A: **Best-effort flush unsynced completions on sign-out, then clear all downloaded content and the completion queue from the device immediately**; nothing learner-identifying is left at rest after sign-out (fail-closed for privacy/DPDP; a shared or handed-off device never leaks the prior learner's content or progress).
- Q: How long may a downloaded lesson remain playable offline before the learner must reconnect to revalidate it? → A: A **bounded, configurable offline window — default 30 days** since last successful validation; past the window the download is marked stale and must be revalidated (re-fetched under a fresh delivery link) on next connectivity before it can be played again (bounds exposure of access-controlled content held offline while keeping a generous study window).
- Q: What is the downloadable-content scope and size limit descoped from 032? → A: Any lesson whose assets are obtainable through 013's delivery links is eligible, capped by a **configurable per-learner total download budget, default 2 GB** on the device (sensible default that protects device storage without a presumptuous hard cap).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner anticipating poor connectivity, I want to download selected lessons and
  their media to my device, so that I can keep studying when I have no connection.
  - Acceptance (Given/When/Then):
    - **Given** a lesson I am enrolled in with downloadable content, **When** I choose to download it,
      **Then** its content and media are saved to my device, the download shows clear progress, and it
      reaches an "available offline" state only when every part has finished.
    - **Given** a download is still in progress or has failed partway, **When** I view it, **Then** it
      is never shown as available offline, and I can retry it.
    - **Given** a lesson is marked available offline, **When** I have no connectivity and open it,
      **Then** it plays and can be completed fully from the device without any network request.

- **P2:** As a learner with a limited device, I want to see how much space my downloads use and free it
  up, so that downloading for offline study never fills my phone.
  - Acceptance (Given/When/Then):
    - **Given** I have downloads on my device, **When** I view my offline content, **Then** I see the
      space each download occupies and the total used.
    - **Given** I no longer need a download, **When** I remove it, **Then** its stored content is
      deleted and the space is reclaimed.
    - **Given** my device lacks enough free space to finish a download, **When** I start or continue it,
      **Then** I am told clearly and no partial item is presented as available offline.

- **P3:** As a learner who studied offline, I want my offline completions to be safe across an app
  restart and to sync back exactly once when I reconnect, so that I never lose work and never see
  duplicates.
  - Acceptance (Given/When/Then):
    - **Given** I completed a downloaded lesson while offline, **When** I force-quit and reopen the app,
      **Then** the captured completion is still present and still shown as pending until it syncs.
    - **Given** captured completions are pending, **When** my device regains connectivity and a sync
      runs, **Then** they are merged into my authoritative record without duplicates and without losing
      earlier completions, and an already-recorded completion has no further effect.
    - **Given** my access to a course was revoked, **When** I attempt to complete or sync content I
      previously downloaded, **Then** the completion is refused just as it would be anywhere else.

## Functional requirements

- **FR-001:** The system MUST let a learner select an eligible lesson for offline use and obtain a
  download index — the set of content and media items that make the lesson playable offline — using the
  platform's sanctioned short-lived, access-controlled delivery links rather than any unprotected path.
- **FR-002:** The system MUST only offer download for content the learner is currently enrolled in and
  permitted to access, and MUST obtain delivery links the same access-controlled way the rest of the
  platform does; an expired link MUST require a fresh link rather than granting open-ended access.
- **FR-003:** The system MUST save downloaded content and media to on-device storage and track each
  download's state — not started, downloading (with progress), available offline, failed — and MUST
  NEVER present a partially downloaded or failed item as available offline.
- **FR-004:** The system MUST let a learner open and fully consume a downloaded lesson — including
  playing its downloaded media and marking it complete — while the device has no connectivity, with no
  network request required for playback.
- **FR-005:** The system MUST show the learner how much device storage each download and the downloads
  in total occupy, and MUST let the learner remove a download and reclaim the storage it used.
- **FR-006:** The system MUST detect when device storage is insufficient to start or finish a download
  and MUST inform the learner clearly, leaving no partial item marked available offline, and MUST let
  the learner free space (by removing downloads they choose) or retry. The system MUST NEVER
  automatically evict or delete a learner's downloads to make room; eviction is always learner-driven,
  so the learner's saved content is never silently destroyed.
- **FR-007:** The system MUST persist the learner's offline completion record on the device so that
  captured completions survive an app restart and remain shown as pending until they sync — replacing
  the transient in-memory queue that does not survive a restart today.
- **FR-008:** The system MUST, on regaining connectivity, replay persisted completions into the
  learner's authoritative record through the existing idempotent completion path, so that resending the
  same captured completion has no additional effect and earlier completions are never lost; a response
  indicating the completion already exists MUST count as a successful sync and be cleared from the
  queue.
- **FR-009:** The system MUST keep a completion in the on-device queue when its send fails, retry it on
  a later sync, and still sync the completions that succeed, so a flaky connection never drops work.
- **FR-010:** The system MUST collapse duplicate captures of the same lesson into a single completion,
  so re-marking a lesson (for example a double-tap) can never produce two completions on the device or
  on the server.
- **FR-011:** The system MUST refuse to record or sync any completion for content the learner is no
  longer enrolled in or no longer has access to, even when that content was previously downloaded, and
  MUST introduce no completion authority of its own beyond the platform's existing rules.
- **FR-012:** The system MUST scope all downloads, offline content, and captured completions a learner
  sees on mobile to that learner's own records within their organization, and MUST NOT expose another
  learner's or another organization's downloads or progress.
- **FR-013:** The system MUST protect downloaded content and captured offline completions stored on the
  device so they are not readable by other apps or users of the device. On sign-out the system MUST make
  a best-effort attempt to flush any unsynced completions, then MUST clear all downloaded content and the
  offline completion queue from the device immediately, so no learner-identifying content or progress
  remains at rest after sign-out (a shared or handed-off device never leaks the prior learner's data).
- **FR-014:** The system SHOULD let downloaded content remain usable while its source remains valid and
  SHOULD handle a download whose underlying asset has since changed or been removed, so the learner is
  not left playing stale content indefinitely. A downloaded lesson MUST remain playable offline only
  within a **bounded, configurable offline window (default 30 days)** since its last successful
  validation; past that window the download MUST be marked stale and MUST be revalidated — re-fetched
  under a fresh access-controlled delivery link — on the next available connectivity before it can be
  played again.

## Key entities (plain-language business concepts)

- **Downloadable lesson:** a lesson a learner has marked for offline use, with an overall download
  state (not started, downloading, available offline, failed), the size it occupies on the device, and
  the moment it became available offline. Composed of one or more downloaded items.
- **Download index:** the set of content and media items that must be on the device for a lesson to play
  offline, each obtained through a short-lived, access-controlled delivery link; the unit of progress
  and of "fully available offline."
- **Downloaded item:** a single stored content or media file on the device belonging to a downloadable
  lesson, with its own fetch state and on-device size; the lesson is available offline only when all of
  its items are present.
- **Offline completion queue (persisted):** the ordered set of lesson completions captured on the
  device, now held in on-device storage so it survives restarts; a derived, reconcilable cache that is
  never the source of truth for completion authority, deduped to one per course-and-lesson.
- **Storage usage:** the per-download and total on-device space attributable to offline content, used to
  inform the learner and to drive removal/eviction decisions.
- **Sync outcome:** the result of replaying the persisted queue — how many completions were accepted and
  which remain to retry; an already-recorded completion counts as accepted with no effect.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A learner can take an eligible lesson from "not downloaded" to "available offline" and
  then open and play it with the device fully disconnected, in 100% of test cases.
- **SC-002:** A partially downloaded or failed lesson is shown as available offline in 0% of cases.
- **SC-003:** A completion captured offline on a downloaded lesson is still present and shown as pending
  after a full app restart in 100% of cases.
- **SC-004:** Re-syncing a batch of captured completions, including ones already on record, results in
  exactly 0 duplicate completions and 0 lost prior completions, and a second sync afterward changes
  nothing.
- **SC-005:** When one completion in a batch fails to send, 100% of the other completions still sync and
  the failed one is retained for a later attempt.
- **SC-006:** Removing a download reclaims at least 99% of the device storage it occupied, and the
  learner can always see the total space their downloads use before and after.
- **SC-007:** When device storage is insufficient, the learner is informed and no partial item is
  presented as available offline, in 100% of such cases.
- **SC-008:** A completion for content the learner is no longer enrolled in or permitted to access is
  recorded in the authoritative record in 0% of cases, even when previously downloaded.
- **SC-009:** 0 instances of a learner seeing another learner's downloads or progress, or any data from
  another organization, on mobile.

## Assumptions

- Assumes feature **032 (mobile experience & offline)** is delivered (the mobile app shell, the Home /
  Course / Certificates screens, the offline completion capture-and-sync core, and the persistence port
  the offline queue is written against — this slice binds that port to real on-device storage and adds
  download).
- Assumes feature **013 (files & media)** is delivered (the only sanctioned way to obtain content/media
  is a short-lived, access-controlled delivery link for an available asset; default link validity is a
  bounded window, so downloads must fetch under a fresh link and cannot rely on a permanent URL).
- Assumes features **016 (progress tracking)** and **034 (course-completed event)** are delivered (the
  authoritative completion record and the idempotent, offline-safe completion path that persisted
  completions replay into; no separate offline-batch endpoint is added here).
- Assumes features **011/012 (courses, lessons & content)** and **015 (enrollment & access)** are
  delivered and expose which lessons exist, which are downloadable, and whether the learner may access
  them.
- This feature is **mobile-app heavy** (apps/mobile) and assembles existing capabilities — secure
  delivery, completion authority — adding on-device download, storage management, and device-persistent
  offline completion. It adds **no new server-side learning rule** and relies entirely on 013/016/034
  for delivery and completion authority. (inferred from 032: the mobile client adds no new backend
  domain module.)
- Default reconciliation remains **server-authoritative and first-capture-wins on the device** (carried
  over from 032); this slice does not change conflict policy, only persistence and download.
- Storage-eviction policy (FR-006) is **prompt-only, learner-driven — never auto-delete**; on sign-out
  (FR-013) the device **best-effort flushes unsynced completions then clears all downloads and the queue
  immediately**; and a downloaded lesson remains playable offline for a **bounded, configurable window
  (default 30 days)** before it must be revalidated under a fresh delivery link (FR-014). The total
  on-device download budget per learner is **configurable, default 2 GB**.

**Implements** MOBILE-OFFLINE; **satisfies** Articles IV, X, XV, XIX (and II/III for the device-persistent,
idempotent offline-sync core).

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.
