// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Root ESLint 9 flat config shared by every workspace package.
 * Each package's `lint` script runs `eslint .` from its own directory;
 * ESLint walks up and finds this config. Ignore patterns are resolved
 * relative to this file.
 */
export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      // Generated code (regenerated from source, not hand-maintained):
      'packages/database/src/generated/**',
      'packages/api-client/src/schema.ts',
      'apps/api/openapi.json',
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
);
