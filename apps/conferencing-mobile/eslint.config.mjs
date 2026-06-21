// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * conferencing-mobile (VideoMeet, consolidation) ESLint config. Self-contained:
 * composes the same strict baseline VideoMeet used at its repo root (recommended
 * JS + TS rules, no-explicit-any, no-console) and layers on the React Native
 * realities. Kept local (not pulling Lumen's @repo/config-eslint) so the RN app
 * lints with its own VideoMeet rule set during consolidation; the other six
 * conferencing-* packages already resolve Lumen's root flat config via discovery.
 *
 *  - the RN entry (`index.js`) and tooling configs (`metro/babel/jest`) are
 *    CommonJS modules that legitimately use `require`, `module`, `__dirname`;
 *  - Jest test files use the jest globals.
 */
export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '.mobile-build/**',
      'android/**',
      'ios/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': 'error',
    },
  },
  {
    // RN tooling configs (metro/babel/jest) MUST be CommonJS — Metro and Jest
    // load them with `require`. Allow require-style imports + Node globals here.
    files: ['*.js', '*.cjs', 'jest.setup.js', 'jest.resolver.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-var-requires': 'off',
    },
  },
  {
    // The RN JS entry point uses ESM import but runs in the Node-ish RN host.
    files: ['index.js'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.es2023,
      },
    },
  },
  {
    files: ['**/*.test.{ts,tsx}', '**/__tests__/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.jest,
      },
    },
  },
);
