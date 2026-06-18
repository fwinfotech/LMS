# @novaflow/mobile

The NovaFlow mobile app (bare React Native), reusing the shared `@novaflow/api-client` and
`@novaflow/view-blocks` packages over the existing sync-server API.

## What's in the static gate (`src/`)

The **tested mobile core** — framework-agnostic, runs in the node test env, green on every gate:

- `SyncEngine` — offline-first writes. A client-minted id doubles as the node id and the
  Idempotency-Key, so a queued write replays to **exactly one** server effect across app restarts
  and dropped acks (**OFFLINE-REPLAY** invariant).
- `AsyncStorageKeyValueStore` — the api-client `KeyValueStore` backed by an injected
  AsyncStorage-shaped device store (in-memory default for tests).
- `myDay()` — buckets tasks into overdue / today / upcoming / noDate for the My Day screen
  (PARTITION: every task in exactly one section).

## What's deferred (`native/`)

`native/App.tsx` is the **reference RN shell**. It imports `react-native` +
`@react-native-async-storage/async-storage`, which need the Metro bundler and Xcode/Android SDK to
build — the CI gate has no native toolchain, so `native/` is **excluded** from `tsconfig`, `eslint`,
and `build`. This matches the roadmap (RN/Expo packaging is a deferred follow-up). To run on device:

```bash
pnpm add react react-native @react-native-async-storage/async-storage
# scaffold native projects (npx @react-native-community/cli init, or Expo prebuild), then:
# point the app entry at native/App.tsx and `react-native run-ios` / `run-android`
```

The screen wires straight into the gated core, so the device build is plumbing, not new logic.
