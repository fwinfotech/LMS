/* eslint-disable no-undef */
// Jest setup for the bare RN app.
//
// @testing-library/react-native auto-registers its matchers and an afterEach
// cleanup when imported here. We additionally stub the native modules that the
// navigation stack pulls in (react-native-screens, safe-area-context) so the
// JS-only test environment (no native runtime, no device) renders the shell.
require('@testing-library/react-native');

// react-native-screens: an inline no-op so native-stack/bottom-tabs render
// under the JS-only test runtime without the native view managers. The screen
// wrappers fall through to plain views (React Navigation tolerates this).
jest.mock('react-native-screens', () => {
  const React = require('react');
  const passthrough = ({ children }) =>
    React.createElement(React.Fragment, null, children);
  return {
    enableScreens: jest.fn(),
    enableFreeze: jest.fn(),
    screensEnabled: () => false,
    // native-stack reads these flags; an empty object yields the JS fallbacks.
    compatibilityFlags: {},
    isSearchBarAvailableForCurrentPlatform: false,
    isNewBackTitleImplementation: false,
    Screen: passthrough,
    ScreenContainer: passthrough,
    ScreenStack: passthrough,
    ScreenStackItem: passthrough,
    ScreenStackHeaderConfig: passthrough,
    NativeScreen: passthrough,
    NativeScreenContainer: passthrough,
    FullWindowOverlay: passthrough,
    SearchBar: passthrough,
  };
});

// safe-area-context: an inline JS mock (frame + zero insets) so
// SafeAreaProvider/useSafeAreaInsets resolve to deterministic values without
// the native module. We do not import the package's own jest/mock.tsx — under
// pnpm its virtual-store dir name is hashed/truncated, which slips past
// transformIgnorePatterns and trips on its `import` syntax.
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const inset = { top: 0, right: 0, bottom: 0, left: 0 };
  const frame = { x: 0, y: 0, width: 390, height: 844 };
  return {
    SafeAreaProvider: ({ children }) => React.createElement(React.Fragment, null, children),
    SafeAreaConsumer: ({ children }) => children(inset),
    SafeAreaView: ({ children }) => React.createElement(React.Fragment, null, children),
    SafeAreaInsetsContext: React.createContext(inset),
    useSafeAreaInsets: () => inset,
    useSafeAreaFrame: () => frame,
    initialWindowMetrics: { insets: inset, frame },
  };
});
