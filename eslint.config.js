// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/dist-desktop/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/data/**',
      'playwright-report/**',
      'test-results/**',
      'packages/core/drizzle/**',
      'apps/desktop/build/**',
      'apps/desktop/release/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['packages/ui/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    files: ['packages/ui/src/components/ui/**/*.tsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    // mongosh init scripts run with shell globals
    files: ['docker/seed/mongo/**/*.js'],
    languageOptions: { globals: { db: 'readonly', NumberDecimal: 'readonly', print: 'readonly' } },
  },
  {
    files: [
      'scripts/**',
      'apps/*/scripts/**',
      'docker/**',
      '**/*.config.{js,ts}',
      'e2e/**',
      'e2e-desktop/**',
    ],
    rules: { 'no-console': 'off' },
  },
);
