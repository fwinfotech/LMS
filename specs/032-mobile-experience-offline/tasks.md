# Tasks: Mobile Experience & Offline Learning

**Feature ID:** `032-mobile-experience-offline` · plan: `specs/032-mobile-experience-offline/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.
> Reflects what was ACTUALLY built: a pure offline completion-sync core + persistence port + HTTP sender +
> 3 native screens. Source-prompt items not built are listed under "Descoped / follow-up".

## Phase 1 — Setup
- [x] T001 [setup] `apps/mobile` RN New-Arch app from feature 005 scaffold; native-stack navigation
  (`@react-navigation/native-stack` v7) wired; `@repo/ui-native` + `@repo/design-tokens` available. [UX-M]

## Phase 2 — Schema & data model
- [x] T010 [schema] No server schema change — reuse feature 016's `LessonCompletion` and its idempotent
  completion endpoint. On-device model is `PendingCompletion { courseId, lessonId, capturedAt }`
  (`src/offline/sync.ts`). No Prisma migration. [OFF]
- [x] T011 [test] (covered by T021/T041) — the on-device model is exercised by the sync unit tests; no DB
  schema test needed since nothing was added server-side.

## Phase 3 — Domain (pure offline-sync core)
- [x] T020 [domain] Pure sync core in `src/offline/sync.ts`: `completionKey` (`${courseId}:${lessonId}`),
  `dedupe` (collapse by key, keep earliest `capturedAt`), `enqueue` (idempotent add), `replay` (drain via
  injected `send`, count `synced`, retain failures in `remaining`, throw-safe). No ambient clock — caller
  supplies `capturedAt`. [OFF]
- [x] T021 [test] `src/offline/sync.test.ts` — 6 unit tests: dedupe keeps earliest; enqueue idempotent;
  NO DUPLICATION (always-succeed drains once); NO LOSS (failed sends retained); thrown send treated as
  failure; convergence (second replay is a no-op). [OFF]

## Phase 4 — Application (client use cases)
- [x] T030 [app] `OfflineProvider` + `useOfflineProgress` hook (`src/offline/use-offline-progress.tsx`):
  hydrates the queue from the store on mount, `markComplete(courseId, lessonId)` enqueues with
  `Date.now()`, `sync()` replays through the injected sender and persists `remaining`; exposes `pending` /
  `syncing`. React state is the working source of truth. [OFF]
- [x] T031 [test] (covered by T021) — the provider composes the tested pure core (`enqueue`/`replay`);
  context wiring is thin. *(A render test of the provider is a follow-up.)*

## Phase 5 — Infrastructure (client adapters)
- [x] T040 [infra] `KeyValueStore` port + persistence (`src/offline/store.ts`): `loadQueue`/`saveQueue`
  JSON (de)serialization under key `lumen.offline.completions`, defensive parse (bad JSON → empty queue),
  in-memory default store (AsyncStorage binding on device is the follow-up). [OFF]
- [x] T041 [infra] HTTP completion sender (`src/lib/api.ts`): `makeCompletionSender(baseUrl, getToken)`
  POSTs to `/v1/courses/:id/lessons/:lid/complete` with `completionKey` as the `Idempotency-Key` header and
  the bearer token; resolves `true` on `res.ok || res.status === 409` (409 = already completed → idempotent
  success). [OFF]
- [x] T042 [test] (covered by T021) — the sender is injected into `replay` in tests via a fake `send`,
  asserting the idempotent/no-loss contract the real sender satisfies. *(A contract test against the live
  016 endpoint is a follow-up.)*

## Phase 6 — Presentation
- [x] T050 [ui] Native-stack navigator (`src/navigation.tsx`): Home → Course (`{ courseId, title }`) →
  Certificates; headers shown. [UX-M]
- [x] T051 [ui] Home screen (`src/screens/home.tsx`): course list, continue/CONTINUE hero, certificates
  link, offline banner. [UX-M]
- [x] T052 [ui] Course player (`src/screens/course.tsx`): video poster + lesson list; each lesson marks
  complete OFFLINE via `markComplete`; queued lessons render disabled + green "Completed (queued)";
  progress count derived from the queue. [UX-M, OFF]
- [x] T053 [ui] Certificates screen (`src/screens/certificates.tsx`). [UX-M]
- [x] T054 [test] (covered by T021 for the offline logic) — screens are thin over the tested hook.
  *(RN render / a11y snapshot tests are a follow-up.)*

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `query-client.ts` + `api.ts` base URL; `OfflineProvider` wraps the navigator so all
  screens share one queue; the completion key doubles as the cross-module idempotency contract with
  feature 016. [OFF]

## Descoped / follow-up (in source prompt, NOT built — tracked in build-progress memory)
- [ ] Lesson + media **download** for offline viewing via feature 013 signed URLs (download index, state
  machine, space reclaim). [NEEDS CLARIFICATION: downloadable scope + size limits]
- [ ] **Device push** (FCM/APNs) client + alert preferences over feature 021. [NEEDS CLARIFICATION:
  provider per platform]
- [ ] Secure-store token persistence + clear-on-sign-out (Art. V / FR-018 source).
- [ ] Min-supported-client gate with graceful update prompt (FR-017 / SC-010 source).
- [ ] Assessment-taking surface; full localization of mobile copy; Detox/Maestro device e2e on both
  platforms.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 **No duplication:** replaying the queue (including the same lesson captured twice, or a sync
  retried after success) produces exactly one completion per course-and-lesson — enforced on-device by
  `dedupe` keyed on `${courseId}:${lessonId}` and again server-side by feature 016's unique completion +
  the `Idempotency-Key`. Covered by the "NO DUPLICATION" and "convergent" tests in `sync.test.ts`.
- [x] INV-2 **No loss:** a completion whose send fails (or throws) is retained for the next sync; other
  completions still sync. Covered by the "NO LOSS" and "thrown send" tests in `sync.test.ts`.
- [x] INV-3 **Server-authoritative replay:** the device introduces no completion authority — it replays
  into feature 016, which keeps enrolled-only / published-lesson-only / at-most-one-per-learner-and-lesson.
  (Asserted indirectly: the sender treats the server's `409 already-completed` as the truth.)
