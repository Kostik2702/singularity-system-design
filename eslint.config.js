import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import maxConditionParts from './eslint-rules/max-condition-parts.js';
import dependencyRules from './.dependency-cruiser.cjs';
import noLiteralOfConstant from './eslint-rules/no-literal-of-constant.js';
import { STYLE_RULES, styleConfig } from './eslint-rules/style-config.js';

const CONSTANTS_DIR = path.join(import.meta.dirname, 'src/common/constants');

/** The maps that a file of src/common/constants exports, each with the file it is imported from. */
async function mapsOfFile(name) {
  const file = path.join(CONSTANTS_DIR, name);
  const exported = await import(pathToFileURL(file).href);

  return Object.entries(exported).map(([map, entries]) => ({ name: map, file, entries }));
}

/**
 * The maps of src/common/constants whose strings src/** takes from them and does not write again (SSD-995,
 * SSD-1007). The folder is the list: a new file there is a new map.
 */
const CONSTANT_MAPS = (
  await Promise.all(
    readdirSync(CONSTANTS_DIR, { recursive: true })
      .filter((name) => name.endsWith('.ts'))
      .sort()
      .map(mapsOfFile),
  )
).flat();

/** The layer rules of dependency-cruiser: a string is not sent to a map that its file cannot import. */
const LAYERS = dependencyRules.forbidden
  .filter((rule) => rule.name.startsWith('layer-'))
  .filter((rule) => rule.to.pathNot !== undefined)
  .map((rule) => ({ from: rule.from.path, to: rule.to.pathNot }));

/** Where the compiler only knows `string`: the places whose value is a value of the named map. */
const PLAIN_STRING_PLACES = [
  {
    map: 'DOM_EVENT',
    firstArgumentOf: ['addEventListener', 'removeEventListener'],
    comparedWithProperty: ['type'],
  },
  { map: 'KEYBOARD_KEY', comparedWithProperty: ['key'], comparedWithVariable: ['key'] },
  {
    map: 'TAURI_COMMAND',
    firstArgumentOf: ['invoke', 'checkInjected'],
    comparedWithVariable: ['command'],
  },
  { map: 'STORAGE_OP', firstArgumentOf: ['checkInjected'] },
  {
    map: 'EDGE_TYPE',
    comparedWithProperty: ['form', 'type'],
    comparedWithVariable: ['form'],
    valueOfProperty: ['form', 'type'],
  },
  {
    map: 'NODE_TYPE',
    comparedWithProperty: ['type'],
    comparedWithVariable: ['typeKey'],
    valueOfProperty: ['type'],
  },
  {
    map: 'MESSAGE_DIRECTION',
    comparedWithProperty: ['direction'],
    comparedWithVariable: ['direction'],
    valueOfProperty: ['direction'],
  },
  {
    map: 'GRPC_CALL',
    comparedWithProperty: ['call'],
    comparedWithVariable: ['call'],
    valueOfProperty: ['call'],
  },
  { map: 'CONTRACT_WARNING', comparedWithProperty: ['code'], valueOfProperty: ['code'] },
  { map: 'HTTP_METHOD', valueOfProperty: ['method'] },
  { map: 'DATA_OPERATION', valueOfProperty: ['operation'] },
  { map: 'I18N_NAMESPACE', valueOfProperty: ['ns'] },
];

/** The rules of this project: ESLint takes one object under one plugin name. */
const LOCAL = {
  rules: {
    ...STYLE_RULES,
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
    rules: { 'no-restricted-syntax': ['error', noDeclarations, noAnonymousInCode] },
  },
  {
    files: ['src/common/types/**'],
    rules: { 'no-restricted-syntax': ['error', noAnonymousInTypes, ...declarationsOnly] },
  },
  {
    files: ['src/common/constants/**'],
    rules: { 'no-restricted-syntax': ['error', ...onlyConstants] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/common/constants/**', 'src/**/*.test.{ts,tsx}'],
    // the expected type of a place decides which map a string belongs to
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'local/no-literal-of-constant': [
        'error',
        {
          maps: CONSTANT_MAPS,
          places: PLAIN_STRING_PLACES,
          layers: LAYERS,
          valueOf: path.join(import.meta.dirname, 'src/common/types/shared/value-of.ts'),
        },
      ],
    },
  },
  ...styleConfig({ root: import.meta.dirname, testFiles: ANY_LENGTH }),
);
