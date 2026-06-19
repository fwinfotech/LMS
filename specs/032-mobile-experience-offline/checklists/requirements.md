# Checklist: REQUIREMENTS — Mobile Experience & Offline Learning

**Feature ID:** `032-mobile-experience-offline`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-011) has at least one acceptance scenario or test
  (FR-002/003/004/005/006/007/008 covered by `sync.test.ts` + the Course screen; FR-001/011 by the 3
  screens over `@repo/ui-native`; FR-009/010 by the server-authoritative replay into feature 016).
- [x] Every built success criterion (SC-001…SC-007) is measurable; SC-002/003/004/006 are verified by the
  6 sync unit tests; SC-005 (survive restart) is satisfied by queue persistence (`store.ts`) — *render-time
  verification is a follow-up*.
- [ ] No [NEEDS CLARIFICATION] markers remain — **3 tracked**: offline conflict policy + learner messaging;
  downloadable-content scope + size limits (download descoped); push provider per platform (push descoped).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): completions replay through the authenticated identity into feature 016;
  no cross-tenant path; the device holds only the signed-in learner's own captured completions.
- [x] Security & authz (Art. V): bearer token sent on the replay call; replay is enrolled-only via 016.
  *(Follow-up: token stored in a secure store + cleared on sign-out — not yet built.)*
- [x] Privacy/consent (Art. VI): no new personal-data capture beyond what 010/016 already govern; on-device
  data is the learner's own completions.
- [x] Async/events (Art. VII/XIV): the sync replay is idempotent + retry-safe (failed/thrown sends
  retained, safe to run repeatedly, convergent). No new outbox subscriber — push remains feature 021's.
- [x] API semantics (Art. X): replay POST carries `Idempotency-Key` (= completion key); `409
  already-completed` treated as idempotent success; `/v1` route consumed.
- [x] Contract-first (Art. XI): no new route added — reuses feature 016's existing endpoint; no client
  regeneration needed. (See `contracts/README.md`.)
- [x] Clean/Hexagonal (Art. XII): pure sync core (no I/O), `KeyValueStore` + `CompletionSender` behind
  ports, thin screens over the hook.
- [x] Frontend/a11y (Art. XVI/XIX): screens consume `@repo/ui-native` + `@repo/design-tokens` (light/dark
  token bridge); offline/queued state rendered explicitly; TanStack Query for server reads.
  *(Follow-up: full i18n of mobile copy, reduced-motion audit, RN a11y snapshots.)*
- [ ] Audit (Art. II/IX): N/A — no server-side mutation added by this feature; completion auditing is owned
  by feature 016.

## Tests (Art. XX)
- [x] Unit (offline-sync core) present and passing — 6 tests in `apps/mobile/src/offline/sync.test.ts`.
- [ ] Integration (repos/SQL/jobs/adapters) — N/A; no server change. Contract test against the 016
  endpoint and provider/screen render tests are documented follow-ups.
- [x] ≥1 safety-invariant test: INV-1 no-duplication + INV-2 no-loss + convergence covered in the unit
  suite (the offline safety property of the feature).

## Gates
- [x] `pnpm turbo run typecheck lint build` green (apps/mobile typechecks + lints; part of the 281-test
  roadmap-complete suite).
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (no new server invariants; the offline
  sync unit tests carry the safety property for this feature).
