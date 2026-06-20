import js from '@eslint/js';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

import noStyleLiterals from './apps/web/eslint-rules/no-style-literals.js';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.turbo/**',
      '**/coverage/**',
      '**/*.tsbuildinfo',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: { 'simple-import-sort': simpleImportSort },
    rules: {
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
    },
  },
  {
    // 061: ban raw hex colors / fixed-pixel layout literals in web component style props (SC-003).
    // Components must read style values from design tokens (t.* / var(--nf-…)).
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/**/*.test.{ts,tsx}'],
    plugins: { novaflow: { rules: { 'no-style-literals': noStyleLiterals } } },
    rules: {
      'novaflow/no-style-literals': ['error', { hexOnly: true }],
    },
  },
  {
    // Config files run in Node and may use console / process.
    files: ['**/*.config.{js,ts}', '**/*.config.*.{js,ts}'],
    rules: {},
  },
);
