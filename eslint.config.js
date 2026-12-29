import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import noLiteralOfConstant from './eslint-rules/no-literal-of-constant.js';
import { CONTRACT_COMMAND } from './src/common/constants/editor/contract-command.ts';
import { LINKED_COMMAND } from './src/common/constants/editor/linked-command.ts';
import { SCHEMA_COMMAND } from './src/common/constants/editor/schema-command.ts';

/** The maps of src/common/constants whose strings src/** takes from them and does not write again (SSD-995). */
const CONSTANT_MAPS = { SCHEMA_COMMAND, CONTRACT_COMMAND, LINKED_COMMAND };

/** Code files whose types already live in src/common/types (SSD-993); SSD-994 widens the list to src/**. */
const TYPES_MOVED = ['src/editor/core/commands.ts'];

const noDeclarationsInCode = [
  {
    selector: 'TSTypeAliasDeclaration, TSInterfaceDeclaration',
    message:
      'Declare the type in src/common/types/<layer>/<entity>.ts and bring it here with `import type`.',
  },
  {
    selector: 'TSTypeLiteral, TSMappedType',
    message:
      'No anonymous object type in code: give it a name in src/common/types/<layer>/<entity>.ts.',
  },
];

const onlyNamedTypes = [
  {
    // the body of `type X = { … }` is the one place where an object type already has a name
    selector:
      ':matches(TSTypeLiteral, TSMappedType):not(TSTypeAliasDeclaration > :matches(TSTypeLiteral, TSMappedType))',
    message:
      'Anonymous object type: declare it as an interface of its own name and refer to it by that name.',
  },
  {
    selector:
      'Program > :not(ImportDeclaration, ExportNamedDeclaration[exportKind="type"], TSTypeAliasDeclaration, TSInterfaceDeclaration)',
    message:
      'src/common/types holds type and interface declarations only: move the code to the layer that runs it.',
  },
  {
    selector: 'ImportDeclaration[importKind!="type"]',
    message: 'src/common/types takes nothing at run time: write `import type`.',
  },
];

const onlyConstants = [
  {
    selector: 'Program > :not(ImportDeclaration, ExportNamedDeclaration[declaration.kind="const"])',
    message:
      'src/common/constants holds `export const … = … as const` only: move the code to the layer that runs it.',
  },
  {
    selector: 'VariableDeclarator:not([init.typeAnnotation.typeName.name="const"])',
    message: 'A constant of src/common/constants is written with `as const`.',
  },
  {
    selector:
      ':function, ClassExpression, CallExpression, NewExpression, TaggedTemplateExpression, ImportExpression',
    message: 'No code in src/common/constants: no functions, classes or calls.',
  },
  {
    selector: 'ImportDeclaration[importKind!="type"]',
    message: 'src/common/constants takes no code: write `import type`.',
  },
];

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
    // a ternary inside a ternary is a riddle: the fork is written as `if` with early return or a map (SSD-1000)
    rules: { 'no-nested-ternary': 'error' },
  },
  {
    // every block has braces, and the logical parts of a body are told apart by a blank line (SSD-997)
    rules: {
      curly: ['error', 'all'],
      // built into ESLint until 11 removes it: then take the same rule from @stylistic/eslint-plugin
      'padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: ['const', 'let', 'var'], next: '*' },
        { blankLine: 'any', prev: ['const', 'let', 'var'], next: ['const', 'let', 'var'] },
        {
          blankLine: 'always',
          prev: '*',
          next: [
            'if',
            'for',
            'while',
            'do',
            'switch',
            'try',
            'return',
            'throw',
            'function',
            'class',
          ],
        },
        {
          blankLine: 'always',
          prev: [
            'if',
            'for',
            'while',
            'do',
            'switch',
            'try',
            'function',
            'class',
            'multiline-block-like',
          ],
          next: '*',
        },
      ],
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: TYPES_MOVED,
    rules: { 'no-restricted-syntax': ['error', ...noDeclarationsInCode] },
  },
  {
    files: ['src/common/types/**'],
    rules: { 'no-restricted-syntax': ['error', ...onlyNamedTypes] },
  },
  {
    files: ['src/common/constants/**'],
    rules: { 'no-restricted-syntax': ['error', ...onlyConstants] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/common/constants/**', 'src/**/*.test.{ts,tsx}'],
    plugins: { local: { rules: { 'no-literal-of-constant': noLiteralOfConstant } } },
    rules: { 'local/no-literal-of-constant': ['error', CONSTANT_MAPS] },
  },
);
