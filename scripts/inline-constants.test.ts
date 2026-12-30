// @vitest-environment node
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, normalizePath, type Plugin, type Rolldown } from 'vite';
import { describe, expect, it } from 'vitest';
import { CONTRACT_COMMAND } from '@/common/constants/editor/contract-command';
import { LINKED_COMMAND } from '@/common/constants/editor/linked-command';
import { SCHEMA_COMMAND } from '@/common/constants/editor/schema-command';
import {
  inlineConstants,
  inlineConstantsPlugin,
  readConstantFiles,
  readMaps,
  type ConstantFiles,
} from './inline-constants';

const COLORS = '/app/src/common/constants/colors.ts';

const FILES: ConstantFiles = new Map([
  [
    COLORS,
    readMaps(
      COLORS,
      `export const COLOR = { red: 'crimson', 'dark-blue': 'navy', one: 1, below: -2 } as const;`,
    ),
  ],
]);

const IMPORT = `import { COLOR } from './colors';\n`;

async function resolveColors(source: string) {
  return source === './colors' ? COLORS : undefined;
}

/** The module after the plugin, without its import line; null when the plugin leaves the module alone. */
async function inlined(body: string, importLine = IMPORT) {
  const result = await inlineConstants(
    { code: importLine + body, id: '/app/src/a.ts' },
    FILES,
    resolveColors,
  );

  return result ? result.code.slice(importLine.length) : null;
}

describe('the values written in place', () => {
  it.each([
    ['a field', 'f(COLOR.red);', 'f("crimson");'],
    ['a key in brackets', "f(COLOR['dark-blue']);", 'f("navy");'],
    ['a number', 'f(COLOR.one.toFixed());', 'f((1).toFixed());'],
    ['a negative number', 'f(COLOR.below ** 2);', 'f((-2) ** 2);'],
    ['a computed key of an object', 'f({ [COLOR.red]: 1 });', 'f({ ["crimson"]: 1 });'],
    ['a label of a switch', 'switch (a) { case COLOR.red: }', 'switch (a) { case "crimson": }'],
    ['the object of a longer chain', 'f(COLOR.red.length);', 'f("crimson".length);'],
    ['an optional read', 'f(COLOR?.red);', 'f("crimson");'],
    ['several places of one line', 'f(COLOR.red, COLOR.red);', 'f("crimson", "crimson");'],
  ])('writes %s', async (_, body, expected) => {
    expect(await inlined(body)).toBe(expected);
  });

  it('knows the map under the name the import gives it', async () => {
    const importLine = `import { COLOR as PAINT } from './colors';\n`;

    expect(await inlined('f(PAINT.red, COLOR.red);', importLine)).toBe('f("crimson", COLOR.red);');
  });
});

describe('a local name that hides the import', () => {
  it.each([
    ['a parameter', 'const f = (COLOR) => COLOR.red;'],
    ['a destructured parameter', 'function f({ a: [COLOR = 1] }) { return COLOR.red; }'],
    ['a rest parameter', 'function f(...COLOR) { return COLOR.red; }'],
    ['a constant of the block', '{ f(COLOR.red); const COLOR = {}; }'],
    ['a var from a nested block', 'function f() { if (a) { var COLOR = {}; } return COLOR.red; }'],
    ['the name of a function', '(function COLOR() { return COLOR.red; });'],
    ['the name of a class', '(class COLOR { f() { return COLOR.red; } });'],
    ['a loop variable', 'for (const COLOR of list) f(COLOR.red);'],
    ['a caught error', 'try {} catch (COLOR) { f(COLOR.red); }'],
    ['a declaration in a switch', 'switch (a) { case 1: let COLOR; f(COLOR.red); }'],
  ])('leaves %s alone', async (_, body) => {
    expect(await inlined(body)).toBeNull();
  });

  it.each([
    ['a parameter', 'const f = (COLOR) => COLOR.red;'],
    ['a var of an inner arrow', 'f(() => { var COLOR = 1; });'],
    ['a var of an inner function', 'f(function () { var COLOR = 1; });'],
  ])('writes the value again outside the scope of %s', async (_, hiding) => {
    const outer = (read: string) => `function outer() { ${hiding} g(${read}); }`;

    expect(await inlined(outer('COLOR.red'))).toBe(outer('"crimson"'));
  });
});

describe('what stays as it is', () => {
  it.each([
    ['the whole map', 'f(Object.values(COLOR));'],
    ['a key known only at run time', 'f(COLOR[key]);'],
    ['the map passed on', 'f(COLOR);'],
  ])('keeps %s', async (_, body) => {
    expect(await inlined(body)).toBeNull();
  });

  it('does not touch a module that takes no constants', async () => {
    const importLine = `import { COLOR } from './palette';\n`;

    expect(await inlined('f(COLOR.red);', importLine)).toBeNull();
  });
});

describe('mistakes', () => {
  it.each(['f(COLOR.green);', "f(COLOR['green']);", 'f(COLOR.toString());'])(
    'stops the build at the unknown key of %s',
    async (body) => {
      await expect(inlined(body)).rejects.toThrow(/Unknown key '\w+' of the constant COLOR/);
    },
  );

  it.each([
    `export const A = ['a'] as const;`,
    `export const A = { a: { b: 'c' } } as const;`,
    `export const A = { ...B } as const;`,
  ])('refuses to read the constants of %s', (code) => {
    expect(() => readMaps(COLORS, code)).toThrow(/A in .*colors\.ts/);
  });
});

it('counts the places in characters, whatever stands before them', async () => {
  const body = "f('жж 😀', COLOR.red, 'ї', COLOR.one);";

  expect(await inlined(body)).toBe(`f('жж 😀', "crimson", 'ї', (1));`);
});

it('gives no source map and adds no line', async () => {
  const code = `${IMPORT}f(COLOR.red);\nf(COLOR.one);\n`;

  const result = await inlineConstants({ code, id: '/app/src/a.ts' }, FILES, resolveColors);

  expect(result?.map).toBeNull();
  expect(result?.code.split('\n')).toHaveLength(code.split('\n').length);
});

const CONSTANTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../src/common/constants');

const REAL_FILES = [
  ['editor/schema-command.ts', 'SCHEMA_COMMAND', SCHEMA_COMMAND],
  ['editor/contract-command.ts', 'CONTRACT_COMMAND', CONTRACT_COMMAND],
  ['editor/linked-command.ts', 'LINKED_COMMAND', LINKED_COMMAND],
] as const;

it.each(REAL_FILES)('reads from %s the same map that the code imports', (file, name, map) => {
  const files = readConstantFiles(CONSTANTS_DIR);

  const read = files.get(normalizePath(join(CONSTANTS_DIR, file)))?.get(name);

  expect(Object.fromEntries(read ?? [])).toEqual(map);
});

/** An entry module that is not on disk: one field of a real map, taken in TypeScript. */
function entryModule(code: string): Plugin {
  return {
    name: 'entry-module',
    resolveId: (source) => (source.endsWith('entry.ts') ? '\0entry.ts' : undefined),
    load: (id) => (id === '\0entry.ts' ? code : undefined),
  };
}

it('leaves no map in the built code', async () => {
  const file = normalizePath(join(CONSTANTS_DIR, 'editor/schema-command'));
  const entry = `
    import { SCHEMA_COMMAND } from '${file}';
    export const kind: string = SCHEMA_COMMAND.addNode;
  `;

  const output = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [entryModule(entry), inlineConstantsPlugin(CONSTANTS_DIR)],
    build: {
      write: false,
      minify: false,
      rolldownOptions: { input: 'entry.ts', preserveEntrySignatures: 'strict' },
    },
  })) as Rolldown.RolldownOutput;

  const [chunk] = output.output;

  expect(chunk.code).toContain('"addNode"');
  expect(chunk.code).not.toContain('updateNode');
});
