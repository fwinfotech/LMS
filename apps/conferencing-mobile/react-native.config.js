/**
 * React Native community CLI config. Points the CLI at the JS entry and the
 * (CI-completed) native project roots. The `bundle` command used by the
 * Windows `build` gate only needs the entry; the platform roots are consumed
 * by `run-android` / `run-ios` on a capable host (see MOBILE.md).
 */
module.exports = {
  project: {
    android: {
      sourceDir: 'android',
    },
    ios: {
      sourceDir: 'ios',
    },
  },
};
