import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import maxConditionParts from './eslint-rules/max-condition-parts.js';
import noLiteralOfConstant from './eslint-rules/no-literal-of-constant.js';
import { CONTRACT_COMMAND } from './src/common/constants/editor/contract-command.ts';
import { LINKED_COMMAND } from './src/common/constants/editor/linked-command.ts';
import { SCHEMA_COMMAND } from './src/common/constants/editor/schema-command.ts';

/** The maps of src/common/constants whose strings src/** takes from them and does not write again (SSD-995). */
const CONSTANT_MAPS = { SCHEMA_COMMAND, CONTRACT_COMMAND, LINKED_COMMAND };

/** The rules of this project: ESLint takes one object under one plugin name. */
const LOCAL = {
  rules: {
    'max-condition-parts': maxConditionParts,
    'no-literal-of-constant': noLiteralOfConstant,
  },
};

/**
 * Tests and their support are not held to the length of a function: a `describe` is a list of cases, and
 * ESLint cannot exempt it by name. The other limits of size hold for them too (SSD-998).
 */
const ANY_LENGTH = [
  'tests/**',
  '**/*.test.*',
  '**/test-support.*',
  '**/*fixture*',
  '**/vitest-setup.ts',
  'src/storage/adapters/contract.ts',
  'src/storage/adapters/tauri/fake-plugin-fs.ts',
];

const functionLength = (max) => ['error', { max, skipBlankLines: true, skipComments: true }];

/** Tests and their support: their types stay next to them (SSD-1003). */
const TYPES_STAY = [
  'src/**/*.test.{ts,tsx}',
  'src/**/*.fixture.{ts,tsx}',
  'src/**/fixtures*.{ts,tsx}',
  'src/**/fixtures/**',
  'src/**/fake-*.{ts,tsx}',
  'src/**/test-support.{ts,tsx}',
  'src/**/vitest-setup.ts',
  'src/storage/testing/**',
  'src/storage/adapters/contract.ts',
  'src/**/*.d.ts',
  'src/common/**',
];

/** Code files where anonymous object types are banned already. */
const NAMED_ONLY = ['src/editor/core/commands.ts'];

/** `declare module` and `declare global` extend the types of others: they stay where they are. */
const noDeclarations = {
  selector:
    ':matches(TSTypeAliasDeclaration, TSInterfaceDeclaration):not(TSModuleDeclaration TSTypeAliasDeclaration, TSModuleDeclaration TSInterfaceDeclaration)',
  message:
    'Declare the type in src/common/types/<layer>/<entity>.ts and bring it here with `import type`.',
};

const noAnonymousInCode = {
  selector: 'TSTypeLiteral, TSMappedType',
  message:
    'No anonymous object type in code: give it a name in src/common/types/<layer>/<entity>.ts.',
};

const noAnonymousInTypes = {
  // the body of `type X = { … }` is the one place where an object type already has a name
  selector:
    ':matches(TSTypeLiteral, TSMappedType):not(TSTypeAliasDeclaration > :matches(TSTypeLiteral, TSMappedType))',
  message:
    'Anonymous object type: declare it as an interface of its own name and refer to it by that name.',
};

const declarationsOnly = [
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

/** Type files where every variant has a name already (SSD-993); the next tickets widen it to the folder. */
const NAMED_TYPES = [
  'src/common/types/editor/{contract-commands,editor-command,editor-selection,schema-commands}.ts',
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
    // a function is small enough to be read at once (SSD-998); what old code breaks is listed in
    // eslint-suppressions.json, and that list only shrinks
    plugins: { local: LOCAL },
    rules: {
      complexity: ['error', { max: 10 }],
      'max-depth': ['error', 3],
      'max-lines-per-function': functionLength(60),
      'local/max-condition-parts': 'error',
    },
  },
  // a component is mostly markup
  { files: ['**/*.tsx'], rules: { 'max-lines-per-function': functionLength(100) } },
  { files: ANY_LENGTH, rules: { 'max-lines-per-function': 'off' } },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  // Two blocks with `no-restricted-syntax` for one file do not add up: the later one replaces the earlier.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: TYPES_STAY,
    rules: { 'no-restricted-syntax': ['error', noDeclarations] },
  },
  {
    files: NAMED_ONLY,
    rules: { 'no-restricted-syntax': ['error', noDeclarations, noAnonymousInCode] },
  },
  {
    files: ['src/common/types/**'],
    rules: { 'no-restricted-syntax': ['error', ...declarationsOnly] },
  },
  {
    files: NAMED_TYPES,
    rules: { 'no-restricted-syntax': ['error', noAnonymousInTypes, ...declarationsOnly] },
  },
  {
    files: ['src/common/constants/**'],
    rules: { 'no-restricted-syntax': ['error', ...onlyConstants] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/common/constants/**', 'src/**/*.test.{ts,tsx}'],
    rules: { 'local/no-literal-of-constant': ['error', CONSTANT_MAPS] },
  },
);
