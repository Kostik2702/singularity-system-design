// @vitest-environment node
// Every check is probed through the config of the project: that it is on, where, and under its own name.
import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { TYPED_LINT_TIMEOUT } from './rule-tester.js';

const root = path.resolve(import.meta.dirname, '..');
// A probe is not the file on disk, and in CI the parser would take the first one from there
const parserOptions = { disallowAutomaticSingleRunInference: true };
const eslint = new ESLint({ cwd: root, overrideConfig: { languageOptions: { parserOptions } } });

// The files of the probes exist: the rules that need types read them as files of the project
const CODE = 'src/app/App/App.tsx';
const TEST = 'src/app/platform-close-count.test.tsx';
const SCRIPT = 'scripts/check-index-size.mjs';
const RULE = 'eslint-rules/declared-names.js';
const SUITE = 'tests/e2e/editor/edges/lanes-names.spec.ts';
const DOM_SUITE = 'tests/editor/contracts/list-filter-focus.test.tsx';
const TESTING = 'src/storage/testing/bytes.ts';
const EVERY_KIND = [CODE, TEST, SCRIPT, RULE, SUITE, DOM_SUITE];

const TYPED = 'declare const value: unknown;\n';
const UNION = "declare const side: 'left' | 'right';\n";

type Probe = [string, string, [string, string]];

// The first and the last line of the function are lines of code too
const HELPER_TOO_LONG = `function build() {\n${'f();\n'.repeat(99)}}`;
const HELPER_AT_LIMIT = `function build() {\n${'f();\n'.repeat(98)}}`;

/** Checks of every kind of file; a type is written only in a TypeScript one. */
const NAME_PROBES: Probe[] = EVERY_KIND.flatMap((file): Probe[] => [
  ['local/yes-no-value', file, ["const isName = 'a';", 'const isName = true;']],
  ['local/no-trailing-underscore', file, ['const world_ = 1;', 'const world = 1;']],
]);
const SHAPE_PROBES: Probe[] = EVERY_KIND.filter((file) => /\.tsx?$/.test(file)).map((file) => [
  '@typescript-eslint/consistent-type-definitions',
  file,
  ['type Row = { id: string };', 'interface Row { id: string }'],
]);

/** Code that glues a call with a body to its neighbour, then the same code apart. */
const BLOCK_CALL_PAIRS: [string, string][] = [
  ['one();\nrun(() => {\n  go();\n});', 'one();\n\nrun(() => {\n  go();\n});'],
  ['run(() => {\n  go();\n});\ntwo();', 'run(() => {\n  go();\n});\n\ntwo();'],
  // The comment belongs to the call: the blank line goes above it
  ['one();\n// why\nrun(() => {\n  go();\n});', 'one();\n\n// why\nrun(() => {\n  go();\n});'],
  // The first and the last statement of a block need nothing outside it
  [
    'function f() {\n  one();\n  run(() => {\n    go();\n  });\n}',
    'function f() {\n  run(() => {\n    go();\n  });\n}',
  ],
  [
    'async function f() {\n  one();\n  await act(async () => {\n    await go();\n  });\n}',
    'async function f() {\n  one();\n\n  await act(async () => {\n    await go();\n  });\n}',
  ],
];

const BLOCK_CALL_PROBES: Probe[] = BLOCK_CALL_PAIRS.flatMap((pair): Probe[] =>
  EVERY_KIND.map((file): Probe => ['local/blank-around-block-call', file, pair]),
);

/** A declaration glued to its neighbour, then the same code apart. */
const DECLARATION_PROBES: Probe[] = EVERY_KIND.map((file): Probe => [
  'local/blank-around-declaration',
  file,
  ['one();\nexport function f() {}', 'one();\n\nexport function f() {}'],
]);

/** A comment that starts with a small letter, then one that the rule takes. */
const CAPITAL_PAIRS: [string, string][] = [
  ['// why', '// Why'],
  ['/* why */', '/* Why */'],
  ['/**\n * why\n */', '/**\n * Why\n */'],
  // Neighbouring lines are one comment: only the first line starts it
  ['// why\n// And more', '// Why\n// and more'],
  ['// why', '// prettier-ignore'],
  ['// why', '/* v8 ignore next */'],
  ['// why', '// `save()` runs first'],
];

const CAPITAL_PROBES: Probe[] = CAPITAL_PAIRS.flatMap((pair): Probe[] =>
  EVERY_KIND.map((file): Probe => ['capitalized-comments', file, pair]),
);

/** Rule, the file the probe pretends to be, then the code it reports and the code it passes. */
const PROBES: Probe[] = [
  ...NAME_PROBES,
  ...SHAPE_PROBES,
  ['max-params', CODE, ['function f(a, b, c, d) {}', 'function f(a, b, c) {}']],
  ['local/named-argument', CODE, ['open(next, true);', "node.classList.toggle('a', true);"]],
  ['@typescript-eslint/naming-convention', CODE, ['const owed = false;', 'const isOwed = false;']],
  ...[
    'expect(save).toHaveBeenCalledExactlyOnceWith(path, undefined);',
    "screen.findByTestId('row', undefined);",
    "vi.stubGlobal('matchMedia', undefined);",
    'ts.preProcessFile(text, true);',
  ].map((call): Probe => ['local/named-argument', CODE, ['open(next, true);', call]]),
  [
    '@typescript-eslint/naming-convention',
    CODE,
    ['function f(all: boolean) {}', 'interface Options { recursive?: boolean }'],
  ],
  [
    '@typescript-eslint/naming-convention',
    CODE,
    ['interface Row { dirty?: boolean }', 'interface Row { disabled?: boolean; isDirty: boolean }'],
  ],
  ...[
    'const isDone = true;',
    'interface Press { shiftKey?: boolean }',
    'interface Flags { __ran?: boolean }',
  ].flatMap((passes): Probe[] =>
    [TEST, 'tests/format/support.ts'].map((file): Probe => [
      '@typescript-eslint/naming-convention',
      file,
      ['const done = true;', passes],
    ]),
  ),
  [
    'local/yes-no-function',
    CODE,
    ['function ready(): boolean { return true; }', 'function isReady(): boolean { return true; }'],
  ],
  ['id-length', CODE, ['const r = 1;', 'const x = { r: 1 };']],
  ['local/type-parameter-name', CODE, ['function f<T>(a: T) {}', 'function f<Value>(a: Value) {}']],
  ['local/yes-no-ref', CODE, ['const alive = useRef(true);', 'const isAlive = useRef(true);']],
  ['local/whole-words', CODE, ['const prev = 1;', 'const previous = 1;']],
  ['local/whole-words', SCRIPT, ['const outIdx = 1;', 'const outIndex = 1;']],
  ['local/whole-words', RULE, ['function f(ctx) {}', 'function f(context) {}']],
  ['local/letter-meaning', CODE, ["const i = 'first';", 'const i = 1;']],
  ['local/letter-meaning', SCRIPT, ["const t = 'tone';", 'const t = () => 1;']],
  ['local/letter-meaning', RULE, ["const x = 'left';", 'const x = 1;']],
  ['local/whole-words', TEST, ['const prev = 1;', 'const previous = 1;']],
  ['local/letter-number', CODE, ['const s1 = 1;', 'const first = 1;']],
  ['local/letter-number', SCRIPT, ['const t0 = 1;', 'const startedAt = 1;']],
  ['local/letter-number', RULE, ['function f(n2) {}', 'function f(node) {}']],
  ['local/letter-number', TEST, ['const d0 = 1;', "const d0 = find('d0');"]],
  [
    'local/whole-words',
    'src/storage/adapters/contract.ts',
    ['const ctx = 1;', 'const context = 1;'],
  ],
  ['local/letter-meaning', TEST, ["const i = 'first';", 'const i = 1;']],
  ['@typescript-eslint/no-magic-numbers', CODE, ['setTimeout(save, 10);', 'const DELAY_MS = 10;']],
  ['@typescript-eslint/no-magic-numbers', SCRIPT, ['send(10);', 'send(2);']],
  ['no-multi-assign', CODE, ['let a; let b; a = b = 1;', 'let a; a = 1;']],
  ['no-return-assign', CODE, ['function f(a) { return (a ??= 1); }', 'function f(a) { a ??= 1; }']],
  ['no-cond-assign', CODE, ['let a; if ((a = next())) {}', 'let a; a = next(); if (a) {}']],
  ['local/no-inner-assign', CODE, ['let a; (a = next()).x;', 'let a; a = next();']],
  [
    'local/no-await-in-condition',
    CODE,
    ['async function f() { if (await g()) {} }', 'async function f() { await g(); }'],
  ],
  ['local/no-void-arrow', CODE, ['run(() => void save());', 'run(() => { void save(); });']],
  [
    'local/no-void-arrow',
    CODE,
    ['function f() { return void save(); }', 'function f() { void save(); }'],
  ],
  ['no-sequences', TEST, ['run(() => (stop(), save()));', 'run(() => { stop(); save(); });']],
  [
    'no-sequences',
    TEST,
    ['function f() { return (stop(), save()); }', 'function f() { stop(); return save(); }'],
  ],
  ['one-var', TEST, ['const x = 1, y = 2;', 'const x = 1;\nconst y = 2;']],
  ['no-useless-return', TEST, ['function f() { save(); return; }', 'function f() { save(); }']],
  ['prefer-template', TEST, ["const path = dir + '/a';", 'const path = `${dir}/a`;']],
  ...['!!value', '+value', "'' + value"].map((coerced): Probe => [
    'no-implicit-coercion',
    SCRIPT,
    [`const made = ${coerced};`, 'const made = Number(value);'],
  ]),
  ['local/no-condition-in-spread', CODE, ['send({ ...(a && b) });', 'send({ ...a });']],
  ['local/no-inline-handler', CODE, ['<a onClick={() => { go(); }} />;', '<a onClick={go} />;']],
  [
    'local/max-ternary-lines',
    CODE,
    ['const n = a\n  ? b\n  : {\n      c,\n      d,\n    };', 'const n = a ? b : c;'],
  ],
  [
    'local/no-nested-ternary',
    CODE,
    ['const n = a ? b : c ?? (d ? e : f);', 'const n = a ? b : call(() => (d ? e : f));'],
  ],
  ['max-lines', CODE, ['\n'.repeat(301), '\n'.repeat(300)]],
  ['max-lines', TEST, ['\n'.repeat(1001), '\n'.repeat(1000)]],
  ['max-lines', TESTING, ['\n'.repeat(1001), '\n'.repeat(1000)]],
  ['local/max-helper-lines', TEST, [HELPER_TOO_LONG, HELPER_AT_LIMIT]],
  ['local/max-helper-lines', TESTING, [HELPER_TOO_LONG, HELPER_AT_LIMIT]],
  ['local/one-component', CODE, ['function A1a() {}\nfunction B1b() {}', 'function Row() {}']],
  ['local/function-declaration', CODE, ['const f = () => 1;', 'function f() {}']],
  ['local/no-ticket-in-comment', CODE, ['// SSD-1', '// why']],
  ['local/no-russian-comment', CODE, ['// почему', '// why']],
  ['local/block-comment-shape', CODE, ['/** a\n * b */', '/**\n * a\n * b\n */']],
  ['local/max-comment-lines', CODE, ['// a\n// b\n// c\n// d', '// a\n// b\n// c']],
  ['@typescript-eslint/no-non-null-assertion', CODE, ['find()!.id;', 'find()?.id;']],
  ['local/max-test-lines', TEST, [`it('a', () => {\n${'f();\n'.repeat(41)}});`, "it('a', f);"]],
  [
    'local/max-test-expects',
    TEST,
    [
      `it('a', () => {\n${'expect(1).toBe(1);\n'.repeat(11)}});`,
      "it('a', () => { expect(1).toBe(1); });",
    ],
  ],
  ['eqeqeq', CODE, ['send(a == b);', 'send(a === b);']],
  ['object-shorthand', CODE, ['send({ x: x });', 'send({ x });']],
  ['no-negated-condition', CODE, ['send(!a ? b : c);', 'send(a ? c : b);']],
  ['local/no-reduce', CODE, ['rows.reduce(add, 0);', 'rows.map(add);']],
  [
    'local/no-error-assign',
    CODE,
    ["Object.assign(new Error('a'), { code });", "new SaveError('a');"],
  ],
  [
    '@typescript-eslint/switch-exhaustiveness-check',
    CODE,
    [
      `${UNION}switch (side) { case 'left': break; }`,
      `${UNION}switch (side) { case 'left': break; case 'right': break; }`,
    ],
  ],
  [
    '@typescript-eslint/no-floating-promises',
    CODE,
    [`${TYPED}Promise.resolve(value);`, `${TYPED}void Promise.resolve(value);`],
  ],
  ['no-restricted-imports', CODE, ["import a from '../a';", "import a from '@/a';"]],
  ['local/no-parent-module', TEST, ["vi.mock('../a');", "vi.mock('@/a');"]],
  [
    'local/import-groups',
    CODE,
    ["import a from './a';\nimport b from '@/b';", "import b from '@/b';\nimport a from './a';"],
  ],
  [
    'local/imports-first',
    CODE,
    ["save();\nimport a from '@/a';\nsave(a);", "import a from '@/a';\nsave(a);"],
  ],
  ...BLOCK_CALL_PROBES,
  ...DECLARATION_PROBES,
  ...CAPITAL_PROBES,
];

async function reportsOf(rule: string, file: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });

  if (result === undefined) {
    throw new Error(`ESLint gave no result for ${file}`);
  }

  const fatal = result.messages.filter((message) => message.fatal);

  expect(fatal).toEqual([]);

  return result.messages.filter((message) => message.ruleId === rule).length;
}

/** What a run prints is held in the tests and their support, not in the product code. */
const PRINTED_PROBES = [TEST, SUITE, DOM_SUITE, 'tests/format/support.ts'];

describe('the text of the tests', { timeout: TYPED_LINT_TIMEOUT }, () => {
  it.each(PRINTED_PROBES)('is checked in %s', async (file) => {
    expect(await reportsOf('local/test-text', file, "it('SSD-1 a', f);")).toBe(1);
    expect(await reportsOf('local/test-text', file, "it('a', f);")).toBe(0);
  });

  it('is not checked in the product code', async () => {
    expect(await reportsOf('local/test-text', CODE, "new Error('нет');")).toBe(0);
  });
});

describe('the style checks of the config', { timeout: TYPED_LINT_TIMEOUT }, () => {
  it.each(PROBES)('%s reports its case in %s', async (rule, file, [bad, good]) => {
    expect(await reportsOf(rule, file, bad)).toBeGreaterThan(0);
    expect(await reportsOf(rule, file, good)).toBe(0);
  });

  it.each(['edge-path/edge-path', 'edge-path/edge-lanes', 'waypoints/waypoint-edit'])(
    'frees %s from the ban of `!` and from nothing else',
    async (name) => {
      const file = `src/canvas/${name}.ts`;
      const code = 'const owed = false;\nfind()!.id;';

      expect(await reportsOf('@typescript-eslint/no-non-null-assertion', file, code)).toBe(0);
      expect(await reportsOf('@typescript-eslint/naming-convention', file, code)).toBe(1);
    },
  );

  it.each([
    ['tests/window/page-crash.mjs', undefined],
    ['tests/e2e/platform/support.ts', 2],
  ])('gives the length of a helper in %s the severity %s', async (file, severity) => {
    const config = await eslint.calculateConfigForFile(path.join(root, file));

    expect(config?.rules?.['local/max-helper-lines']?.[0]).toBe(severity);
  });

  it.each([
    ['tests/window/page-crash.mjs', undefined],
    ['tests/e2e/platform/support.ts', 2],
  ])('gives the blank lines around declarations in %s the severity %s', async (file, severity) => {
    const config = await eslint.calculateConfigForFile(path.join(root, file));

    expect(config?.rules?.['local/blank-around-declaration']?.[0]).toBe(severity);
  });

  // Read from the config: the probe holds for a file that is not there yet
  it.each([
    ['src/canvas/edge-path/search.ts', 0],
    ['src/canvas/edge-path/line-rules.test.ts', 2],
    ['src/canvas/edge/flow-edge/flow-edge.tsx', 2],
  ])('gives the ban of `!` in %s the severity %i', async (file, severity) => {
    const config = await eslint.calculateConfigForFile(path.join(root, file));

    if (config?.rules?.['@typescript-eslint/no-non-null-assertion'] === undefined) {
      throw new Error(`No ban of \`!\` in the config of ${file}`);
    }

    expect(config.rules['@typescript-eslint/no-non-null-assertion'][0]).toBe(severity);
  });

  it.each([
    ['@typescript-eslint/no-magic-numbers', TEST, 'send(10);'],
    ['max-lines', 'src/common/types/app/platform.ts', '\n'.repeat(301)],
    ['local/max-test-lines', CODE, `it('a', () => {\n${'f();\n'.repeat(41)}});`],
  ])('leaves %s off in %s', async (rule, file, code) => {
    expect(await reportsOf(rule, file, code)).toBe(0);
  });
});
