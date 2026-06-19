# Implementation Plan: Mobile Experience & Offline Learning

**Feature ID:** `032-mobile-experience-offline`
**Inputs:** `speckit-prompts/032-mobile-experience-offline/plan.md` · spec: `specs/032-mobile-experience-offline/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 for tooling); React 19 / React Native New
  Architecture for the app.
- **Primary Dependencies:** bare React Native (New Arch), `@react-navigation/native-stack` v7, TanStack
  Query v5, `@repo/ui-native` + `@repo/design-tokens`. No new server dependency — the client replays into
  feature 016's existing idempotent completion endpoint via `fetch` with an `Idempotency-Key`. Persistence
  is a tiny `KeyValueStore` port (in-memory default; AsyncStorage on device).
- **Storage:** PostgreSQL is **unchanged** by this feature — features 016/013 own all learning data. On the
  device: a single persisted JSON queue under key `lumen.offline.completions` holding pending completions
  (`courseId`, `lessonId`, `capturedAt`). The queue is a derived, reconcilable cache, never the source of
  truth. *(Built scope; secure-store for tokens and a download index are documented follow-ups.)*
- **Testing:** Vitest — 6 unit tests for the pure offline-sync core (`dedupe`, `enqueue`, `replay`)
  asserting no-duplication, no-loss, throw-safety, and convergence. *(Detox/Maestro device e2e and contract
  tests against the 016 endpoint are documented follow-ups.)*
- **Target Platform:** RN mobile (`apps/mobile`); no API change.
- **Project Type:** SpecKit "Mobile + API" structure within the 4-app monorepo (apps/api, web, admin,
  mobile) — this feature builds `apps/mobile` only; no new backend domain module.
- **Performance Goals:** offline mark-complete is local and instant (turns green on tap); a captured batch
  reconciles in one sync pass on reconnect; the sync loop is O(unique completions) and safe to run
  repeatedly. *(SC-002 < 2s download-and-play targets from the source prompt apply to the descoped download
  capability.)*
- **Constraints:** offline replay is **server-authoritative and idempotent** (Art. II/VII/X) — the device
  never invents completion authority; the completion key `${courseId}:${lessonId}` doubles as the
  `Idempotency-Key` so the server dedupes again; tenant + own-learner isolation flows through the
  authenticated identity (Art. IV/V); the on-device cache is derived and reconcilable (Art. VIII); UI built
  on `@repo/ui-native` + `@repo/design-tokens`, light/dark, accessible (Art. XVI/XIX); TanStack Query owns
  server state, the offline queue is the only sanctioned client-persisted state.
- **Scale/Scope:** a learner enrolled in tens of courses; realistic offline queues up to ~50 captured
  completions between syncs.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. The offline path is additive over feature 016; no business
  rule is duplicated or relaxed on the device; reconciliation defers to the server outcome.
- [x] Gate 2 (post-design): re-checked. Idempotency-Key applied on the replay POST; queue is derived state;
  no cross-tenant path; no new server module. Deviation: the broad source-prompt scope (download, push,
  secure-store, min-client gate, assessments) was descoped to a pure, tested sync core — recorded below.

Key article notes:
- **Art. II (domain invariants):** the device replays into 016's idempotent ingestion; it asserts
  no-duplicate / no-loss / convergence in tests rather than re-implementing the unique-completion rule.
- **Art. III (use-case purity):** the sync core (`sync.ts`) is pure — `capturedAt` is supplied by the
  caller (no ambient clock), and `replay` takes a `send` function, so there is no HTTP/storage coupling in
  the core logic.
- **Art. VIII (cache is derived):** the offline queue is a reconcilable cache hydrated from storage on
  mount; React state is the working source and the server is authoritative.
- **Art. X (API semantics):** replay POST carries `Idempotency-Key`; a `409 already-completed` is treated
  as an idempotent success (item drained, not retried forever).
- **Art. XVI/XIX (frontend/a11y):** screens consume `@repo/ui-native` + `@repo/design-tokens` (light/dark
  token bridge); offline/queued state is rendered explicitly.

## Design notes

- **data-model.md:** no new server learning entities — reuse feature 016's `LessonCompletion` and its
  idempotent completion endpoint. On-device model: `PendingCompletion { courseId, lessonId, capturedAt }`,
  persisted as a JSON array under `lumen.offline.completions`. No Prisma change, no migration.
- **contracts/:** **no new routes.** Reuse `POST /v1/courses/:id/lessons/:lid/complete` (feature 016,
  idempotent, accepts `Idempotency-Key`). See `contracts/README.md` for the consumed contract and the
  client-side idempotency convention.
- **application (client use cases, pure):** `dedupe` (collapse by `${courseId}:${lessonId}`, keep earliest
  capture), `enqueue` (idempotent add), `replay` (drain via injected `send`, retain failures). Surfaced
  through the `OfflineProvider` React context: `markComplete`, `sync`, `pending`, `syncing`.
- **infrastructure (client adapters):** `KeyValueStore` port with an in-memory default and an
  AsyncStorage binding on device; `loadQueue`/`saveQueue` JSON (de)serialization; `makeCompletionSender`
  HTTP adapter that POSTs the completion with the key as `Idempotency-Key` and resolves `true` on
  `res.ok || 409`.
- **presentation:** thin native-stack screens — Home (course list + continue + certificates link), Course
  (video poster + lesson list with offline mark-complete, progress derived from the queue), Certificates.
  Queued state renders explicitly (a queued lesson button is disabled and shows "Completed (queued)").
- **frontend:** `apps/mobile` over `@repo/ui-native` + `@repo/design-tokens`; React Navigation v7;
  TanStack Query reserved for server reads; the offline queue is the only client-persisted state and is
  reconciliation-driven.
- **observability:** the `replay` outcome reports `synced` count and `remaining` items, the hook surface
  for telemetry/dedup counts. *(Spans + correlation-ID propagation are a documented follow-up.)*
- **quickstart.md:** mark a lesson complete offline → confirm it shows queued and survives a restart →
  run sync → confirm it drains with no duplicate → run sync again → confirm a no-op. Run the 6 unit tests.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Source-prompt scope (lesson/media download, FCM/APNs push, alert preferences, assessment taking, secure-store token persistence + sign-out clear, min-supported-client gate) descoped to a pure offline completion-sync core + 3 screens. | Native download/push and device e2e require a provisioned dev machine + provider credentials not available in the autonomous build; the high-value, testable safety property (no-loss / no-duplication offline sync) was delivered and gated. | Shipping the full surface untested would violate Art. XX (test-per-code-task) and ship unverifiable native code; the descoped items are tracked as follow-ups in the build-progress memory. |
| Per-item sync-rejection messaging (FR-009 source / SC-004 source) not surfaced to the learner; a failed send is silently retained for retry. | The pure core returns `remaining` for retry, satisfying no-loss; learner-facing rejection UX depends on the descoped richer surface. | Inventing rejection copy/UX without the broader screens would be speculative; tracked as a follow-up. |
| Conflict-resolution policy left as a carried assumption (server-authoritative + first-capture-wins on device). | The server (016) is the single source of truth and dedupes idempotently, so a device-side policy choice cannot corrupt the record. | A bespoke client conflict policy would duplicate server authority (Art. III violation). |
