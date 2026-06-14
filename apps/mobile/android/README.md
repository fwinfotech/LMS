# android/

The native Android project is completed on a capable host (not the Windows dev
machine where this app was scaffolded — iOS can't build on Windows and an
Android device-build is out of scope for the JS-level gates). The Gradle project
(`app/`, `gradlew`, `settings.gradle`, etc.) is generated/copied per the steps
in [`../MOBILE.md`](../MOBILE.md) with `applicationId = com.videomeet.app` and
RN autolinking enabled.

Committed here now:

- `fastlane/` — `debug` / `beta` / `release` lanes (see MOBILE.md).

Build outputs (`build/`, `.gradle/`, `local.properties`, `*.keystore`) are
gitignored and never committed.
