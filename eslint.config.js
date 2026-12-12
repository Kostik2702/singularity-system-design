import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist',
      'node_modules',
      'coverage',
      'playwright-report',
      'test-results',
      'src-tauri/target',
      // Vite cacheDir that the acceptance stand (docs/acceptance.conf.sh acc_pwsetup) puts in the copy's root (SSD-401).
      '.vite-cache',
      // The debug self-check's page scripts are Rust `include_str!` data (SSD-233, Q17), not app code.
      'src-tauri/src/selfcheck/*.js',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
);
