# @repo/mobile — React Native client

The bare React Native client for VideoMeet. This document covers the scaffold's
architecture, the **JS-level gates that run anywhere (incl. Windows)**, and the
**native iOS/Android builds that require a Mac / Linux CI host** (they cannot run
on the Windows dev machine where this was scaffolded).

## Stack (pinned)

| Concern        | Choice | Version |
| -------------- | ------ | ------- |
| Runtime        | React Native (bare, New Architecture ON) | `0.86.0` |
| UI library     | React | `19.2.7` (matches the repo's web/admin) |
| Navigation     | `@react-navigation/native` + `native-stack` + `bottom-tabs` | `7.3.1` / `7.17.3` / `7.18.0` |
| Native deps    | `react-native-screens` / `react-native-safe-area-context` | `4.25.2` / `5.8.0` |
| Data fetching  | `@tanstack/react-query` | `5.101.0` |
| API client     | `@repo/api-client` (generated openapi-fetch — **the only HTTP types**, Article XIX) | workspace |
| i18n           | `i18next` + `react-i18next` (en + hi) | `26.3.1` / `17.0.8` |
| Forms          | `react-hook-form` + `zod` + `@hookform/resolvers` | `7.78.0` / `4.4.3` / `5.4.0` |
| Tests          | `jest` + `@testing-library/react-native` + `react-test-renderer` | `29.7.0` / `13.3.3` / `19.2.7` |

`react`/`zod`/`@tanstack/react-query`/`i18next`/`react-i18next`/`react-hook-form`
versions are deliberately the **same** as `apps/web` so the workspace resolves a
single copy and the patterns transfer 1:1.

## Monorepo + Metro strategy (recorded decision)

pnpm's default `node-linker` is **isolated/symlinked**. A bare RN app's Metro
must resolve hoisted deps and watch the repo root. There were two routes:

1. **Metro config** — `watchFolders=[repoRoot]` + `nodeModulesPaths` + Metro's
   modern symlink/package-exports support. (chosen)
2. **`node-linker=hoisted`** in `pnpm-workspace.yaml`. (rejected)

**We chose route 1.** Flipping the linker to `hoisted` re-lays-out
`node_modules` for **all seven** workspace packages and is high-risk for the 4
existing, already-green packages. Route 1 is local to `apps/mobile/metro.config.js`
and touches nothing else. See that file for the exact config; the key bits are
`watchFolders`, `nodeModulesPaths`, `unstable_enableSymlinks`, and
`unstable_enablePackageExports`.

The workspace packages (`@repo/api-client`, `@repo/shared`) expose their built
`dist` via `exports`. `pnpm -r build` builds them **before** `@repo/mobile`
(topological order), so the Metro bundle resolves the same artifacts a published
consumer would. (Typecheck and Jest instead resolve the package **source** via
`tsconfig.base` `paths` and a `moduleNameMapper`, mirroring the web app's vite
alias.)

### babel/jest pnpm gotchas (already handled)

- **`transformIgnorePatterns`** is rewritten for pnpm's `.pnpm/<name>@<ver>`
  virtual store layout — the stock RN pattern assumes a flat `node_modules` and
  would leave every RN/ESM dep untransformed (its `import` syntax then throws).
- **`@babel/plugin-transform-export-namespace-from`** is enabled in
  `babel.config.js` because `zod@4` (a `@repo/shared` dep) ships
  `export * as ns from '...'`, which the RN preset's commonjs transform asserts
  on otherwise.
- **Native-module mocks** for `react-native-screens` and
  `react-native-safe-area-context` are inlined in `jest.setup.js` (we do not
  import the packages' own `jest/mock.tsx` — under pnpm their virtual-store dir
  names are hashed/truncated and slip past `transformIgnorePatterns`).

## Gates that run on Windows (JS-level only)

From `apps/mobile/`:

```bash
pnpm typecheck   # tsc --noEmit (strict, no any)
pnpm lint        # eslint . (no console.log, no any)
pnpm test        # jest + @testing-library/react-native
pnpm build       # react-native bundle (Metro) -> .mobile-build/ (validates the JS graph)
```

`pnpm build` is what `pnpm -r build` invokes for this package. It runs
`react-native bundle --platform android` to produce a release JS bundle in
`.mobile-build/` (gitignored). This **validates the entire module graph resolves
and transpiles** without a device, emulator, Gradle, or Xcode — the right
verification for a Windows host.

> iOS native builds are **impossible on Windows**, and an Android device-build is
> not part of these gates. Do **not** run `gradlew` / `xcodebuild` / an emulator
> here.

## Native builds (Mac / Linux CI only — NOT on this Windows host)

### Prerequisites

- **Android**: JDK 17, the Android SDK (API 35+) + NDK, a configured signing
  keystore. Set the keystore path/passwords via `android/gradle.properties` or
  env on the CI host (never commit the keystore — `.gitignore` covers `*.keystore`).
- **iOS** (Mac only): Xcode 16+, CocoaPods, an Apple Developer account, and code
  signing via `match` (certs/profiles in a private repo) or manual profiles.

### Generating / completing the native projects

This scaffold ships the JS app + tooling. The `android/` and `ios/` native
projects are completed on a capable host with the RN community CLI:

```bash
# From apps/mobile on a Mac/Linux host (one-time, if android/ios are not fully present):
npx @react-native-community/cli@20.1.3 init VideoMeet --version 0.86.0 --directory .tmp-rn
# then copy .tmp-rn/android and .tmp-rn/ios in, set applicationId/bundleId to
# com.videomeet.app, and wire autolinking (it picks up the workspace deps).
```

> The bundle id / application id is `com.videomeet.app` (used by the Fastlane
> Appfiles).

### Android build (CI / Linux / Mac)

```bash
cd apps/mobile/android
./gradlew clean
./gradlew assembleRelease     # APK
./gradlew bundleRelease       # AAB for Play
```

### iOS build (Mac only)

```bash
cd apps/mobile/ios
pod install
xcodebuild -workspace VideoMeet.xcworkspace -scheme VideoMeet -configuration Release
```

### Fastlane (no-EAS)

Lanes live in `android/fastlane/Fastfile` and `ios/fastlane/Fastfile`:

| Platform | Lane | Purpose |
| -------- | ---- | ------- |
| android  | `debug`  | assemble a debug APK (smoke) |
| android  | `beta`   | signed AAB → Play **internal** track |
| android  | `release`| promote internal → **production** |
| ios      | `dev`    | pod install + build (no signing) |
| ios      | `beta`   | signed build → **TestFlight** |
| ios      | `release`| submit latest TestFlight build for review |

Run on the capable host, e.g.:

```bash
cd apps/mobile && bundle exec fastlane android beta
cd apps/mobile && bundle exec fastlane ios beta
```

Signing material and store credentials are supplied via env on CI
(`SUPPLY_JSON_KEY`, `FASTLANE_APPLE_ID`, `FASTLANE_TEAM_ID`, keystore vars) and
are **never** committed.

## App shell (what feature batches reuse)

`src/app.tsx` composes the providers every feature screen depends on, in order:

`SafeAreaProvider` → `I18nextProvider` → `QueryClientProvider` → `AuthProvider`
→ `NavigationContainer` → `RootNavigator` (bottom-tabs + a Home native-stack).

- **API client**: `src/lib/api-client.ts` — one typed `@repo/api-client` client
  with bearer-attach + stale-token refresh-and-retry (mirrors `apps/web`).
- **Errors**: `src/lib/api-error.ts` — Zod-validated binding envelope with
  `isForbidden` (403) / `isConflict` (409) helpers for typed handling.
- **Session**: `src/context/session-store.ts` (in-memory store) +
  `src/context/auth-context.tsx` (`useAuth`, `useSignIn`, `useSignOut`).
- **i18n**: `src/i18n.ts` + `src/locales/{en,hi}.ts` (hi typed against en;
  `src/i18n-types.d.ts` makes `t()` keys compile-checked).
- **Screens**: `src/screens/` placeholders (Home/Join/Auth) establishing the
  StyleSheet + i18n + RHF/Zod patterns; per-feature screens come in later batches.
```
