# Workstream D (mobile) — mobile fold-in plan (conferencing-mobile + novaflow-mobile → apps/mobile)

> Build-ready, honest assessment + sequenced plan for folding the standalone React Native apps into the
> unified `apps/mobile`. Produced 2026-06-28 from a direct read of the three apps. **The screen fold is
> gated on a native React Native version unification that cannot be verified in an unattended run — it
> needs a human with the iOS/Android native toolchain. This document is the deliverable; the native fold
> is flagged needs-human (see the BLOCKER).** Mirrors `docs/FRONTEND-FOLDIN-PLAN.md` for the web.

## What actually exists (verified)

| App | RN | Nature | Navigation | Screens |
|-----|----|--------|------------|---------|
| `@repo/mobile` (target) | **0.78.0** | Lumen learner app | one `native-stack` | Home, Course, Certificates, OfflineDownloads |
| `@repo/conferencing-mobile` | **0.86.0** | full VideoMeet app | `bottom-tabs` + 6 nested `native-stack`s (Auth/Meetings/Join/Records/Notifications/Admin) | account, admin, auth, join, meetings, notifications, records, session |
| `@repo/novaflow-mobile` | *(none)* | **logic-only library** (0 `.tsx`, 26 `.ts`) | — | NONE — `auth/`, `selectors/` (my-day, dashboard, schedule, rollups, productivity, node-access, optimistic), `storage/` (async-storage), `sync/` (sync-engine), `attachments/` |

Two consequences that shape everything:
1. **conferencing-mobile is a full RN UI** built for RN **0.86**; `apps/mobile` is RN **0.78**.
2. **novaflow-mobile has NO screens** — it is the offline logic (selectors/sync/storage/auth) for a
   workspace mobile UI that *does not exist yet*. "Folding NovaFlow mobile" is therefore **building a new
   Workspace mobile UI on top of this logic**, not relocating screens.

## THE BLOCKER (why this is needs-human, not overnight-safe)

A React Native app links **exactly one** native `react-native` version (Metro bundles one JS RN; the
iOS/Android projects link one native runtime). The web fold worked because pnpm deduped `react` /
`react-router` / `react-query` to a single JS copy — **that trick does not exist for the native runtime.**
Folding RN 0.86 screens into a RN 0.78 app requires unifying to one RN version (recommend upgrading
`apps/mobile` 0.78 → 0.86), which means:

- a native upgrade (0.78 → 0.86 spans several RN releases — Gradle/AGP, CocoaPods, Hermes, the New
  Architecture defaults, and breaking JS API changes),
- re-linking native modules (`react-native-screens` 4.25, `react-native-safe-area-context` 5.8, and any
  media SDK — see the live-room note),
- **a real build + boot on an iOS simulator AND an Android emulator** to verify it runs.

None of that is verifiable in this unattended environment (no native toolchain / simulators here).
Shipping a TypeScript-only "fold" that cannot be native-built would be false green — so it is **not**
done here. M1 below is the human checkpoint the integration roadmap already anticipated.

## VERIFIED on the real iOS toolchain (2026-06-28)

Attempted an actual simulator build to ground this plan (Xcode 26.6, iPhone 17 sim, CocoaPods 1.16.2):

- **The native pipeline works** — `xcodebuild` compiled hundreds of RN pods for `arm64-apple-ios15.1-simulator` (SDK 26.5) without trouble.
- **The baseline `apps/mobile` (RN 0.78) build FAILS** at the RN codegen "Generate Specs" phase:
  ```
  [Codegen] Processing rnscreens
  [Codegen] Error: Unknown prop type for "accessibilityContainerViewIsModal": "undefined"
  Command PhaseScriptExecution failed with a nonzero exit code
  ```
- **Root cause (the smoking gun for M1):** `apps/mobile` pins `react-native-screens@^4.9.1`, but the
  monorepo **hoists it to 4.25.2** — conferencing-mobile pins exactly `4.25.2` and the `^4.9.1` range
  permits it, so pnpm dedupes both apps onto 4.25.2. react-native-screens **4.25.2's component spec is
  incompatible with RN 0.78's codegen** → the build can't even compile in the workspace.
- **Therefore the fix is NOT to downgrade screens** (that would break conferencing-mobile, which needs
  4.25.2 for RN 0.86). The fix is to **upgrade `apps/mobile` to RN 0.86 (= M1)** — which makes screens
  4.25.2 compatible AND unifies the native version for the fold. This single finding both confirms the
  M1 direction (upgrade, don't downgrade) and explains why the fold can't be faked at the JS layer: the
  shared native module is already on the newer version.
- **Not yet built:** conferencing-mobile (RN 0.86) — recommended as M1's first concrete check (it should
  be Xcode-26-friendly and is the version to standardize on).

This is iterative human-in-the-loop native work (build → fix native version → rebuild → boot), which is
why it stays needs-human rather than being forced in an unattended run.

## Single-copy / skew checklist (mirror the web fold)

- `react` 19.2.7 (conferencing) vs `^19` (mobile) → align to 19.2.7 (fine).
- `@tanstack/react-query` 5.101 vs `^5.62` → dedupes to one (fine), so a shared QueryClient bridge works.
- `@react-navigation/*` v7 in both (native ✓, plus `bottom-tabs` 7.18 from conferencing) → compatible.
- i18n: conferencing ships `i18next@26` + `react-i18next@17`; `apps/mobile` has no i18n yet → the folded
  conferencing screens keep their own i18n instance (same bridge pattern as web `ConferencingI18nProvider`).
- **Live room note:** `conferencing-mobile` declares NO `livekit`/`@livekit/react-native` dependency, so
  the mobile "session" screens are NOT a LiveKit media client today (likely view/control only, or a
  deferred media plane). Confirm the intended mobile media approach before promising a live mobile room.

## Sequenced plan

| # | Slug | What | Verifiable unattended? |
|---|------|------|------------------------|
| **M1** | rn-version-unify | Upgrade `apps/mobile` RN 0.78 → 0.86; re-link native modules; build + boot iOS sim + Android emulator | ❌ **needs-human (native toolchain)** — the gate for everything below |
| M2 | mobile-principal-bridge | Pure-TS bridge: seed `@repo/conferencing-api-client` (+ novaflow client) auth from the LMS principal (mirror web D1 `bridgeSignIn`/`applyPrincipal`); restructure `RootNavigator` to a 3-tab shell (Learn / Meetings / Workspace) | ✅ TS typecheck/lint (but inert until M1 lands the screens — low standalone value, do WITH M3) |
| M3 | meetings-mobile-fold | Mount conferencing-mobile's stacks (auth/meetings/join/account/session/records/notifications/admin) under the Meetings tab; reuse conferencing-api-client; auth via the M2 bridge | ❌ needs native build + simulator verify |
| M4 | workspace-mobile-build | **Build** a Workspace mobile UI (net-new — no screens to fold) on novaflow-mobile's selectors/sync/storage; or defer | ❌ larger; net-new UI, needs native verify |

**Recommended order:** M1 (human) → M2 + M3 together (the bridge is only meaningful with the screens) →
M4 last (or defer — it is net-new product, not a fold).

## Honest bottom line

The mobile fold is **one increment of overnight-safe work (M2, and only alongside M3) gated behind a
mandatory human native step (M1)**, plus a net-new build (M4). The web fold (D1–D10) is complete and
merged; the mobile fold should be picked up in a session with the iOS/Android native toolchain, starting
at M1. Until then `apps/mobile`, `apps/conferencing-mobile`, and `apps/novaflow-mobile` remain separate
and individually green (typecheck/lint).
