/** The checks of the shared code style: which are on, where, and what old code and libraries force. */
import path from 'node:path';
import awaitInCondition from './await-in-condition.js';
import blankAroundBlockCall from './blank-around-block-call.js';
import blankAroundDeclaration from './blank-around-declaration.js';
import commentRules from './comment-rules.js';
import importRules, { PARENT_PATH } from './import-rules.js';
import innerAssign from './inner-assign.js';
import letterMeaning from './letter-meaning.js';
import letterNumber from './letter-number.js';
import maxTernaryLines from './max-ternary-lines.js';
import namedArgument from './named-argument.js';
import nestedTernary from './nested-ternary.js';
import oneComponent from './one-component.js';
import selectorRules from './selector-rules.js';
import testSizeRules from './test-size-rules.js';
import testText from './test-text.js';
import wholeWords from './whole-words.js';
import yesNoValue from './yes-no-value.js';

export const STYLE_RULES = {
  ...selectorRules,
  ...commentRules,
  ...importRules,
  ...testSizeRules,
  'named-argument': namedArgument,
  'no-await-in-condition': awaitInCondition,
  'no-nested-ternary': nestedTernary,
  'no-inner-assign': innerAssign,
  'max-ternary-lines': maxTernaryLines,
  'one-component': oneComponent,
  'whole-words': wholeWords,
  'letter-meaning': letterMeaning,
  'letter-number': letterNumber,
  'yes-no-value': yesNoValue,
  'blank-around-block-call': blankAroundBlockCall,
  'blank-around-declaration': blankAroundDeclaration,
  'test-text': testText,
};

const MAX_PARAMETERS = 3;
const MAX_FILE_LINES = 300;
const MAX_TEST_FILE_LINES = 1000;

/** Calls of the browser, the language and libraries that take a bare value among their arguments. */
const FOREIGN_CALLS = [
  'addEventListener',
  'removeEventListener',
  'toggle',
  'createElementNS',
  'cloneNode',
  'JSON.stringify',
  // `i18next`, zod, vitest and its matchers
  'addResourceBundle',
  'zod.catch',
  'vi.stubEnv',
  'toHaveBeenCalledWith',
  'toHaveBeenLastCalledWith',
  'toHaveBeenNthCalledWith',
  'toHaveProperty',
  'toHaveBeenCalledExactlyOnceWith',
  // `testing-library` and the TypeScript compiler
  'findByTestId',
  'vi.stubGlobal',
  'ts.preProcessFile',
];

/** Support of tests that the length limits of `eslint.config.js` do not name. */
const MORE_TEST_SUPPORT = ['src/**/fake-*.{ts,tsx}', 'src/**/fixtures/**'];

/** Yes/no names somebody else chose: see the reason at each. */
const FOREIGN_NAMES = [
  // A field of the saved settings file
  'autosave',
  // Attributes of HTML and the props of Radix and React Flow that repeat them
  'checked',
  'disabled',
  'open',
  'readOnly',
  'required',
  'selected',
  // A prop of the Radix dialog that the props of our dialog repeat
  'defaultOpen',
  // The option of `mkdir` and `remove` of the Tauri fs plugin, which its fake repeats
  'recursive',
  // The result of a call, as in `Response.ok`
  'ok',
  // Options of `addEventListener` and fields of a keyboard event, which the fakes of tests repeat
  'capture',
  'repeat',
  'shiftKey',
  // The option of the Playwright locators
  'exact',
  // The answer of `MediaQueryList`
  'matches',
  // The result of `safeParse` of zod
  'success',
];

/** Words that tools read in a comment and that the rule does not skip by itself, as it skips `eslint-…`. */
const TOOL_DIRECTIVES = 'prettier-ignore|v8 ignore';

const PREFIXES = ['is', 'has', 'can', 'should', 'IS_', 'HAS_', 'CAN_', 'SHOULD_'];

const NOT_FOREIGN = { regex: `^(${FOREIGN_NAMES.join('|')})$`, match: false };

const YES_NO_NAME = {
  types: ['boolean'],
  format: ['PascalCase', 'UPPER_CASE'],
  prefix: PREFIXES,
  filter: NOT_FOREIGN,
};

const NAMING = [
  { selector: ['variable', 'parameter'], ...YES_NO_NAME },
  // A destructured name is the name of a field, which is checked where it is declared
  {
    selector: ['variable', 'parameter'],
    modifiers: ['destructured'],
    types: ['boolean'],
    format: null,
    filter: NOT_FOREIGN,
  },
  {
    selector: ['classProperty', 'parameterProperty', 'typeProperty', 'accessor'],
    ...YES_NO_NAME,
  },
];

// A `__name` is a flag a test hangs on the window of the page: it must not look like a name of the app
const NOT_FOREIGN_IN_TESTS = { ...NOT_FOREIGN, regex: `^(__.*|${FOREIGN_NAMES.join('|')})$` };

const TEST_NAMING = NAMING.map((option) => ({ ...option, filter: NOT_FOREIGN_IN_TESTS }));

/** The loops of the line geometry read indexes computed on the line above. */
const HOT_LOOP_FILES = ['src/canvas/edge-path/**/*.ts', 'src/canvas/waypoints/waypoint-edit*.ts'];

const EVERY_FILE = {
  files: ['**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
  rules: {
    'max-params': ['error', MAX_PARAMETERS],
    'local/named-argument': ['error', { foreign: FOREIGN_CALLS }],
    'local/yes-no-function': 'error',
    'local/yes-no-ref': 'error',
    'id-length': ['error', { min: 2, exceptions: ['i', 'x', 'y', 't', '_'], properties: 'never' }],
    'local/type-parameter-name': 'error',
    'local/no-trailing-underscore': 'error',
    '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
    '@typescript-eslint/no-magic-numbers': [
      'error',
      {
        ignore: [-1, 0, 1, 2],
        enforceConst: true,
        ignoreEnums: true,
        ignoreNumericLiteralTypes: true,
        ignoreReadonlyClassProperties: true,
        ignoreTypeIndexes: true,
      },
    ],
    'no-multi-assign': 'error',
    'no-sequences': ['error', { allowInParentheses: false }],
    'one-var': ['error', 'never'],
    'object-shorthand': ['error', 'properties'],
    'no-return-assign': ['error', 'always'],
    'no-cond-assign': ['error', 'always'],
    'local/no-inner-assign': 'error',
    'local/no-await-in-condition': 'error',
    'local/no-void-arrow': 'error',
    'no-useless-return': 'error',
    'prefer-template': 'error',
    'no-implicit-coercion': ['error', { boolean: true, number: true, string: true }],
    'local/no-condition-in-spread': 'error',
    'local/no-inline-handler': 'error',
    'local/blank-around-block-call': 'error',
    'local/max-ternary-lines': 'error',
    'local/no-nested-ternary': 'error',
    // Every line counts, blank ones and comments too: the reader scrolls through all of them
    'max-lines': ['error', { max: MAX_FILE_LINES }],
    'local/function-declaration': 'error',
    'local/no-ticket-in-comment': 'error',
    'local/no-russian-comment': 'error',
    'local/max-comment-lines': 'error',
    'local/block-comment-shape': 'error',
    // Neighbouring `//` lines are one comment; a name from the code takes backticks and keeps its case
    'capitalized-comments': [
      'error',
      'always',
      { ignoreConsecutiveComments: true, ignorePattern: TOOL_DIRECTIVES },
    ],
    '@typescript-eslint/no-non-null-assertion': 'error',
    eqeqeq: ['error', 'always'],
    'no-negated-condition': 'error',
    'local/no-reduce': 'error',
    'local/no-error-assign': 'error',
    'local/type-signature-parameter-name': 'error',
    'no-restricted-imports': [
      'error',
      { patterns: [{ regex: PARENT_PATH, message: 'Start the path at the root: `@/…`.' }] },
    ],
    'local/no-parent-module': 'error',
    'local/import-groups': 'error',
    'local/imports-first': 'error',
  },
};

function typedFiles(root) {
  return {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: path.resolve(root) },
    },
    rules: {
      '@typescript-eslint/naming-convention': ['error', ...NAMING],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
    },
  };
}

/** The types of a set of files: from the nearest project, or from the one named. */
function typesFrom(root, parserOptions) {
  return { parserOptions: { ...parserOptions, tsconfigRootDir: path.resolve(root) } };
}

/** What every declared name is held to, in the product code and in the tests. */
function wholeNames(root) {
  const scripts = ['scripts/**/*.{ts,mts,js,mjs}', 'eslint-rules/**/*.{ts,js}'];
  const typedNames = { 'local/letter-meaning': 'error', 'local/yes-no-value': 'error' };

  return [
    {
      files: ['src/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}', ...scripts],
      rules: { 'local/whole-words': 'error', 'local/letter-number': 'error' },
    },
    // The types of the other files of `src/**` come from the block of typed files above
    { files: ['src/**/*.{ts,tsx}'], rules: typedNames },
    {
      files: ['src/**/*.test.{ts,tsx}'],
      languageOptions: typesFrom(root, { projectService: true }),
    },
    {
      files: [...scripts, 'tests/**/*.ts'],
      languageOptions: typesFrom(root, { project: './tsconfig.node.json' }),
      rules: typedNames,
    },
    {
      files: ['tests/**/*.tsx'],
      languageOptions: typesFrom(root, { project: './tsconfig.tests-dom.json' }),
      rules: typedNames,
    },
    // The product code gets the same check from the block of typed files above
    {
      files: ['src/**/*.test.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
      rules: { '@typescript-eslint/naming-convention': ['error', ...TEST_NAMING] },
    },
  ];
}

/**
 * `testFiles` are tests and their support: they keep literal numbers, a file has up to 1000 lines, and
 * a function that is no `describe`, test or hook up to 100; `tests/window/**` is free of that last one.
 */
export function styleConfig({ root, testFiles }) {
  return [
    EVERY_FILE,
    {
      files: EVERY_FILE.files,
      ignores: ['tests/window/**'],
      rules: { 'local/blank-around-declaration': 'error' },
    },
    typedFiles(root),
    ...wholeNames(root),
    { files: ['**/*.{tsx,jsx}'], rules: { 'local/one-component': 'error' } },
    {
      files: ['**/*.{test,spec}.*'],
      rules: { 'local/max-test-lines': 'error', 'local/max-test-expects': 'error' },
    },
    {
      files: [...testFiles, ...MORE_TEST_SUPPORT],
      rules: {
        '@typescript-eslint/no-magic-numbers': 'off',
        'max-lines': ['error', { max: MAX_TEST_FILE_LINES }],
      },
    },
    {
      files: [...testFiles, ...MORE_TEST_SUPPORT],
      // The files of the self-check of the window stay as they are
      ignores: ['tests/window/**'],
      rules: { 'local/max-helper-lines': 'error' },
    },
    { files: ['src/common/types/**', '**/*.d.ts'], rules: { 'max-lines': 'off' } },
    { files: [...testFiles, ...MORE_TEST_SUPPORT], rules: { 'local/test-text': 'error' } },
    {
      files: HOT_LOOP_FILES,
      ignores: ['**/*.test.ts'],
      rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
    },
  ];
}
