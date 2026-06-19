# Research: Mobile Experience & Offline Learning

**Feature ID:** `032-mobile-experience-offline`

Brief record of the key UI/frontend and offline-sync decisions, grounded in the built `apps/mobile`.

## Decisions

- **Pure, injectable sync core.** The offline logic (`dedupe`, `enqueue`, `replay`) lives in `sync.ts` with
  no I/O: `capturedAt` is passed in (no ambient clock) and `replay` takes a `send` function. This keeps the
  safety-critical logic unit-testable without a device or network and keeps it pure per Art. III.

- **Idempotency by completion key, doubled as the Idempotency-Key.** A completion is keyed
  `${courseId}:${lessonId}`. Completing a lesson is inherently idempotent (feature 016 enforces a unique
  completion per learner+lesson), so the device dedupes locally on that key and the same string is sent as
  the `Idempotency-Key` header — the server dedupes again. A double-tap or a retried sync can never produce
  two completions. *Alternative rejected:* a client-generated random UUID per capture — it would not let
  the device collapse duplicate captures of the same lesson before sending.

- **First-capture-wins on the device; server-authoritative overall.** `dedupe` keeps the earliest
  `capturedAt` (the first time the learner finished). The reconciliation truth is the server; the device
  never invents completion authority. This resolves the source-prompt's open conflict-policy question with
  a safe default (recorded as a carried assumption, not a new client rule).

- **409 = idempotent success.** The HTTP sender resolves `true` on `res.ok || res.status === 409`, so a
  completion the server already had is drained from the queue rather than retried forever — convergence.

- **Failed/thrown sends are retained (no-loss).** `replay` keeps any item whose `send` returns false or
  throws, so a flaky connection never drops captured progress; sync is safe to run repeatedly and is
  convergent (a second run after success is a no-op).

- **Queue is derived, reconcilable state (Art. VIII).** The on-device queue (`store.ts`, JSON under
  `lumen.offline.completions`) is hydrated on mount and is a cache, not the source of truth. React state is
  the working source; the server is authoritative. A `KeyValueStore` port keeps it AsyncStorage-bindable on
  device while defaulting to in-memory for tests/dev. Bad JSON parses to an empty queue (defensive).

- **Thin screens over a shared hook.** `OfflineProvider` wraps the native-stack navigator so Home, Course,
  and Certificates share one queue. The Course screen derives its progress count from the queue and renders
  queued lessons as disabled + green "Completed (queued)", making offline/pending state explicit (FR-008).

- **Design system + native-stack.** Screens consume `@repo/ui-native` style atoms + `@repo/design-tokens`
  (light/dark token bridge) and `@react-navigation/native-stack` v7, matching the design handoff (036
  re-skin).

## Descoped (decisions deferred to follow-ups)

- Lesson/media **download** via feature 013 signed URLs (and its download-state machine + space reclaim).
- **Device push** (FCM/APNs) + alert preferences over feature 021.
- Secure-store token persistence + clear-on-sign-out; min-supported-client gate; assessment surface;
  full mobile-copy localization; Detox/Maestro device e2e.

These were descoped to deliver a tested, gate-green offline safety core within the autonomous build; they
are tracked in the build-progress memory as documented follow-ups.
