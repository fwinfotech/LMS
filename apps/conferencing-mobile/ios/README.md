# ios/

The native iOS project is completed on a **Mac** (iOS cannot build on Windows,
where this app was scaffolded). The Xcode project/workspace (`VideoMeet.xcodeproj`,
`VideoMeet.xcworkspace`, `Podfile`, etc.) is generated/copied per the steps in
[`../MOBILE.md`](../MOBILE.md) with `bundleId = com.videomeet.app` and RN
autolinking via CocoaPods.

Committed here now:

- `fastlane/` — `dev` / `beta` / `release` lanes (see MOBILE.md).

Build outputs (`build/`, `Pods/`, `Podfile.lock`, `xcuserdata`) are gitignored
and never committed.
