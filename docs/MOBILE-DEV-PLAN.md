# Lumen Mobile — Development Plan & Roadmap (apps/mobile)

> **Historical note.** Written while this repository also contained the VideoMeet (conferencing) and
> NovaFlow (workspace) products. Both were removed before the open-source release; findings about them
> no longer apply.

> Phase-0 output for the autonomous mobile build (`/overnight-product-build`, 2026-06-30).
> Source of truth for resumption across context compaction. Companion memory:
> `mobile-build-directive`, `mobile-build-progress`.

## Run context (READ FIRST)

- **A concurrent overnight-build session is active in the main checkout**, advancing the linear
  backend slice sequence (it merged `112-idempotency-inflight-reservation` into `main` mid-session and
  is continuing 113+). Two git-mutating loops in one working dir would corrupt each other.
- **Therefore all mobile work runs in an isolated git worktree:** `../LMS-mobile-build`
  on integration branch **`mobile-build`** (branched off `main` @ `6adc4ff6`). The shared primary dir is
  never touched.
- **Slice numbering uses the 200-band** (`200-mobile-*`) to avoid colliding with the backend's 112+
  sequence.
- **Main merges are DEFERRED.** `main` is contended (can't be checked out in two worktrees), so each
  slice is committed gate-green on its own `200-*` branch and merged `--no-ff` into `mobile-build`.
  `mobile-build` is kept green-and-mergeable after every slice. Final merge of `mobile-build` → `main`
  is handed off in the morning report (or done at run end only if `main` is observably idle).

## Mobile gate (differs from the backend gate — no DB layer)

Run from the worktree before every slice commit:

```bash
cd ../LMS-mobile-build
pnpm turbo run typecheck lint build --filter=@repo/mobile --filter=@repo/api-client   # + any touched pkg
pnpm exec eslint <changed paths> --fix        # pre-commit hook is disabled in worktrees — lint manually
npx vitest run --project unit apps/mobile packages/api-client      # unit
npx vitest run --project invariants apps/mobile packages/api-client # the slice's safety invariants
```

- `apps/mobile` has no `build` script → build is a no-op for it; `@repo/api-client` is consumed as TS
  source (no build). Touched packages with a build (e.g. `@repo/ui-native`) must build green.
- **DB-backed integration/invariant suites are N/A**: mobile changes are frontend-only and cannot affect
  backend/DB invariants. Running them would also contend with the concurrent session's `lumen_test`. The
  full backend gate stays the concurrent session's responsibility.
- **Native build (iOS/Android) and on-device E2E are NOT in the automated gate** — they require the
  native toolchain/simulators and a running API. Flagged as a human follow-up in the morning report.
- **Tests must stay PURE.** Never import `react-native`/`@repo/ui-native` from a test file — the Vitest
  `unit`/`invariants` projects run in a node env with no native. Keep logic in `lib/` (pure, tested);
  RN views are thin and typecheck-only. (Mirror the existing offline core + `@repo/novaflow-api-client`.)

## Constitution (mobile-adapted articles)

- **Auth/session** — tokens in a secure `TokenStore` (keychain) port; access in memory + refresh
  persisted; auto-refresh on 401 (exactly once, no loops); tokens never logged; sign-out is a
  fail-closed wipe of tokens + queue + downloads.
- **Tenancy** — org/tenant id derived from authenticated **token claims**, never a hardcoded constant;
  every request carries correct org context (`X-Org-Id`).
- **API discipline** — one typed client (`@repo/api-client` over `openapi-fetch` + generated `schema.ts`)
  on the `{ data, meta }` envelope + `/v1`; `Idempotency-Key` on unsafe writes; typed error codes mapped
  to user-facing states.
- **Offline-first** — writes queued idempotently (existing `completionKey`); reads cached via React Query
  persistence; downloaded media never auto-evicts; sign-out wipes all at-rest learner data.
- **Clean separation** — pure core (clients, mappers, reducers, selectors) in `lib/` with tests; RN views
  thin; cross-product reuse via `@repo/conferencing-api-client` / `@repo/novaflow-api-client`.
- **Strict TS** — `import type` for type-only imports; guard `noUncheckedIndexedAccess`; spread
  conditional props (`exactOptionalPropertyTypes`); `btoa`/`atob` not `Buffer` in tests.
- **a11y / i18n** — accessibility labels on interactive components; i18n-ready strings.
- **Testing & gate** — every slice ships unit + ≥1 pure safety-invariant test; gate green before commit.

## Architecture decisions (locked)

1. **API client**: build the real `createApiClient` in `@repo/api-client` over the **already-generated**
   `src/schema.ts` (11.7k lines, from committed `openapi.json`) + `openapi-fetch`. No API boot needed.
   Auth-header + 401→refresh→retry middleware live in the package (pure, fake-injectable); the app wires
   the keychain token store. Mirror `@repo/novaflow-api-client`'s transport/auth/offline-queue shape.
2. **UI components**: build in `apps/mobile/src/components/ui/` (typecheck-covered, lower overnight risk
   than `tsup`+RN package builds). Promoting them to `@repo/ui-native` is a documented follow-up.
3. **Navigation**: keep 3 tabs (Learn/Meetings/Workspace); add an `AuthGate` switch (loading →
   AuthStack → RootTabs) and per-tab stacks; Profile is a stack pushed from the Home header (not a 4th
   tab).
4. **State**: TanStack Query owns server state (one query-key namespace per domain); the imperative
   offline completion queue stays the system of record for writes (exactly-once), invalidating progress
   queries on replay; persist read cache via async-storage persister for cold offline browse.

## Roadmap (ordered; build top-to-bottom)

| # | Branch | Implements | Safety invariant it adds |
|---|--------|-----------|--------------------------|
| 200 | `200-mobile-api-client` | `@repo/api-client` real client: `createApiClient`, auth + refresh middleware, envelope unwrap, error normalization | AUTH-HEADER (bearer iff token), REFRESH-ONCE (single retry, no loop), NO-TOKEN-LEAK (none after clear) |
| 201 | `201-mobile-config-identity` | central config (env base URL) + `decodeJwtClaims` + `resolveTenantId(token)` replacing hardcoded `X-Org-Id` | TENANT-FROM-TOKEN (org from claims, never demo constant) |
| 202 | `202-mobile-auth-session` | `AuthProvider` reducer + `TokenStore` port (keychain) + sign-out wipe wiring | SESSION-PERSIST (restore on init), SIGNOUT-WIPE (fail-closed order) |
| 203 | `203-mobile-app-wiring` | mount Login + `AuthGate`, per-tab stacks, inject real token provider + `learnerId` + native stores; migrate `lib/api.ts` onto api-client | AUTHED-OFFLINE-FETCH (offline-index carries bearer) |
| 204 | `204-mobile-ui-primitives` | `src/components/ui/*` (Button, Input, ListCardRow, ProgressBar, Card, Header, Avatar, IconButton, Skeleton, EmptyState, Toast, Badge, Divider, SectionHeader) + pure style helpers | (pure) STYLE-MAP determinism |
| 205 | `205-mobile-learn-data` | mappers + query hooks: enrollments, course-learn, progress, catalog, course-detail; query-key registry | (pure) mapper/envelope + continue-learning selection |
| 206 | `206-mobile-home-course` | wire HomeScreen (live enrollments/continue/sync) + CourseScreen (live learn, progress, offline complete → invalidate) | PROGRESS-INVALIDATION on replay; idempotent completion preserved |
| 207 | `207-mobile-catalog-enroll` | CatalogScreen + SearchScreen (debounced suggest) + CourseDetailScreen (rating/reviews/enroll) | (pure) search-debounce + facet logic |
| 208 | `208-mobile-certificates-programs` | CertificatesScreen (program-credentials) + ProgramDetail | (pure) credential mapper |
| 209 | `209-mobile-profile-settings` | Profile/Preferences (locale)/Security/Sessions | (pure) session list mapper |
| 210 | `210-mobile-assessments` | AssessmentList/Take/SubmissionResult | NO-SUBMIT-BEFORE-ATTEMPT; answer state machine |
| 211 | `211-mobile-social` | Discussions/Threads + DMs + Reviews | (pure) unread-count + thread mapper |
| 212 | `212-mobile-conferencing` | live-sessions list/detail → bridge LMS token into conferencing fold | TOKEN-BRIDGE (LMS token reaches fold; no VideoMeet login) |
| 213 | `213-mobile-workspace` | NovaFlow live data via `@repo/novaflow-api-client` + myDay selectors | (pure) myDay bucketing on live data |
| 214 | `214-mobile-notifications-support-consent` | notifications prefs, support tickets, consent, billing/checkout (backend gaps flagged) | (pure) consent-gate |

## Backend gaps (flag, don't block — scope mobile around them)

1. **No notification feed** endpoint (only `GET/PUT /v1/notifications/preferences`) → NotificationsScreen
   scoped to preferences in v1.
2. **No per-course certificate list** (only `GET /v1/me/program-credentials`) → Certificates shows
   program credentials in v1.
3. **No checkout-create / payment-intent** route (only coupon/refund/subscription-cancel/trials) → paid
   purchase deep-links to web in v1.
4. **No push-token registration** route → push deferred.
5. **Refresh-token shape** from `/v1/auth/login` to confirm against `schema.ts` before 202.

## Risks

- RN video player not chosen (M4/`206`+ video playback) — must coexist with conferencing WebRTC native
  modules. Decision needed before real playback; v1 can ship text/PDF lessons + poster.
- Concurrent backend session may change `openapi.json`/`schema.ts`; mobile branches off a fixed main and
  reconciles at final merge (disjoint files → expected clean).
