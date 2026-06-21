const path = require('node:path');

/**
 * Jest config for the bare RN app.
 *
 *  - `preset: 'react-native'` wires the RN transformer, the haste map and the
 *    native-module mocks.
 *  - `transformIgnorePatterns` is widened so the RN/navigation/workspace ESM
 *    packages are transpiled by babel-jest (node_modules are skipped by default).
 *  - `moduleNameMapper` resolves the workspace packages to their TypeScript
 *    source (mirrors tsconfig.base `paths` + the vite alias in apps/web) so
 *    tests run against source without a pre-build.
 *  - `setupFilesAfterEnv` installs @testing-library/react-native matchers and a
 *    few native-module mocks (see jest.setup.js).
 *
 * @type {import('jest').Config}
 */
const monorepoRoot = path.resolve(__dirname, '..', '..');

module.exports = {
  preset: '@react-native/jest-preset',
  resolver: '<rootDir>/jest.resolver.js',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  moduleNameMapper: {
    '^@repo/conferencing-api-client$': path.resolve(
      monorepoRoot,
      'packages',
      'conferencing-api-client',
      'src',
      'index.ts',
    ),
    '^@repo/conferencing-domain$': path.resolve(
      monorepoRoot,
      'packages',
      'conferencing-domain',
      'src',
      'index.ts',
    ),
  },
  // pnpm lays modules out under node_modules/.pnpm/<name>@<ver>/node_modules/<name>.
  // The default RN ignore pattern anchors on a flat node_modules path, so the
  // `.pnpm` segment makes every RN/ESM dep look "ignored" (untransformed) and
  // its `import` syntax then throws. This pattern transforms the RN/navigation/
  // workspace ESM deps in BOTH the flat and the .pnpm-virtual-store layouts.
  transformIgnorePatterns: [
    'node_modules/.pnpm/(?!((jest-)?react-native|@react-native(-community|-mask)?|@react-navigation|react-native-screens|react-native-safe-area-context|@repo)[@+])',
  ],
  testMatch: ['<rootDir>/src/**/*.test.{ts,tsx}', '<rootDir>/src/**/__tests__/**/*.{ts,tsx}'],
  haste: {
    defaultPlatform: 'android',
    platforms: ['android', 'ios', 'native'],
  },
};
