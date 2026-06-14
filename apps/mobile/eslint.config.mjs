// @ts-check
import globals from 'globals';
import rootConfig from '../../eslint.config.mjs';

/**
 * apps/mobile ESLint config. Composes the shared root flat config (strict TS,
 * no-explicit-any, no-console) and layers on the React Native realities:
 *
 *  - the RN entry (`index.js`) and tooling configs (`metro/babel/jest`) are
 *    CommonJS modules that legitimately use `require`, `module`, `__dirname`;
 *  - Jest test files use the jest globals.
 *
 * No `any` and no `console.log` remain lint errors everywhere (inherited).
 */
export default [
  {
    ignores: ['.mobile-build/**', 'android/**', 'ios/**', 'coverage/**'],
  },
  ...rootConfig,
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
];
